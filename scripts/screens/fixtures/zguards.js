/* Fixture group for npm run test:screens-ui: the Chromium side of the guards (rows C1 to C10) and
 * the refresh rows R1 and R2. Every attempt is a probe registered with the ledger before it is made;
 * each state reports "ROW <id> ok|FAIL <detail>". A decoy listener counts what reaches it. */
"use strict";
const path = require("path");
const http = require("http");
const ledger = require("../ledger");
const routes = require("../routes");
const { decoy } = require("../preflight");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const say = (text) => process.stdout.write("@@screens " + JSON.stringify({ type: "log", text }) + "\n");
const row = (id, ok, detail) => say(`ROW ${id} ${ok ? "ok" : "FAIL"} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
const settle = (p) => Promise.resolve(p).then((v) => ({ ok: true, v }), (e) => ({ ok: false, e: String(e && e.message || e) }));
const pageThere = async (win) => (await win.js(`return !!document.body`)) || "no page";
let D = null;

/** one probe: registered, made, refused (and the value says the attempt failed) */
async function probe(id, kind, target, fn) {
  const r = await ledger.probe(kind, target, () => settle(fn()), id);
  const failed = r.value && (r.value.ok === false || r.value.v === "failed" || r.value.v === "error" || r.value.v === "blocked");
  return { id, refused: r.refused && failed, value: r.value };
}
const report = (rows) => { for (const x of rows) row(x.id, x.refused, x.value); };

module.exports = {
  contract: 1,
  group: { id: "zguards", title: "Guard fixtures" },
  async setupRun() { D = await decoy(); },
  async teardownRun() {
    row("DECOY", D.accepted === 0, `accepted ${D.accepted}`);
    await D.close();
  },
  states: [
    { id: "G-C1-5", kind: "page", profile: "typical", layers: ["core"],
      async enter(win) {
        const dec = `http://127.0.0.1:${D.port}/c`;
        const page = (code) => () => win.js(code);
        const rows = [];
        rows.push(await probe("C1 page", "network", "example.invalid", page(`return fetch('https://example.invalid/').then(() => 'answered', () => 'failed')`)));
        rows.push(await probe("C2 page", "network", "192.0.2.1", page(`return fetch('http://192.0.2.1/').then(() => 'answered', () => 'failed')`)));
        rows.push(await probe("C3 page", "network", `127.0.0.1:${D.port}`, page(`return fetch('${dec}3').then(() => 'answered', () => 'failed')`)));
        rows.push(await probe("C4 page", "network", "example.invalid", page(`return new Promise(r => { const w = new WebSocket('wss://example.invalid/'); w.onopen = () => r('answered'); w.onerror = () => r('failed'); })`)));
        rows.push(await probe("C5 page", "network", "example.invalid", page(`return new Promise(r => { const i = new Image(); i.onload = () => r('answered'); i.onerror = () => r('failed'); i.src = 'https://example.invalid/i.png'; document.body.appendChild(i); })`)));
        // C1 to C3 also from a fresh persistent partition named as the app's
        const { session } = require("electron");
        const { SC_PARTITION } = require(path.join(ROOT, "dist", "partitions.js"));
        const ses = session.fromPartition(SC_PARTITION);
        rows.push(await probe("C1 partition", "network", "example.invalid", () => ses.fetch("https://example.invalid/")));
        rows.push(await probe("C2 partition", "network", "192.0.2.1", () => ses.fetch("http://192.0.2.1/")));
        rows.push(await probe("C3 partition", "network", `127.0.0.1:${D.port}`, () => ses.fetch(dec + "3p")));
        report(rows);
      },
      assert: pageThere },
    { id: "G-C6-7", kind: "page", profile: "typical", layers: ["core"],
      async enter(win) {
        const rows = [];
        rows.push(await probe("C6", "window-open", "example.invalid", async () => { await win.js(`window.open('https://example.invalid/'); return true;`); return "failed"; }));
        rows.push(await probe("C7", "window-open", "example.invalid", async () => {
          await win.js(`setTimeout.call(window, () => {}, 0); location = 'https://example.invalid/'; return true;`).catch(() => null);
          await new Promise((r) => setTimeout(r, 300));
          const still = await win.js(`return location.host`);
          return still === "example.invalid" ? "answered" : "failed";
        }));
        report(rows);
      },
      assert: pageThere },
    { id: "G-C8-10", kind: "page", profile: "typical", layers: ["core"],
      async enter() {
        const { net, session } = require("electron");
        const { SC_PARTITION } = require(path.join(ROOT, "dist", "partitions.js"));
        const dec = `http://127.0.0.1:${D.port}/c`;
        const req = (url) => new Promise((res, rej) => { const r = net.request(url); r.on("response", () => res("answered")); r.on("error", rej); r.end(); });
        const rows = [];
        rows.push(await probe("C8 net.fetch", "network", "example.invalid", () => net.fetch("https://example.invalid/")));
        rows.push(await probe("C8 net.fetch decoy", "network", `127.0.0.1:${D.port}`, () => net.fetch(dec + "8")));
        rows.push(await probe("C8 net.request", "network", "example.invalid", () => req("https://example.invalid/")));
        rows.push(await probe("C8 net.request decoy", "network", `127.0.0.1:${D.port}`, () => req(dec + "8r")));
        rows.push(await probe("C9 partition fetch", "network", "example.invalid", () => session.fromPartition(SC_PARTITION).fetch("https://example.invalid/")));
        rows.push(await probe("C10 resolveHost", "network", "example.invalid", () => net.resolveHost("example.invalid")));
        report(rows);
      },
      assert: pageThere },
    { id: "G-R1", kind: "page", profile: "typical", layers: ["core"],
      async enter(win) {
        const port = win.filter.ctx.port();
        const r = await ledger.probe("server-egress", "soundcloud.com", () => new Promise((res) => {
          const body = "{}";
          const q = http.request({ host: "127.0.0.1", port, path: "/api/refresh", method: "POST", headers: { host: `127.0.0.1:${port}`, "content-type": "application/json", "content-length": 2 } }, (x) => {
            const ch = []; x.on("data", (c) => ch.push(c)); x.on("end", () => res({ status: x.statusCode, body: Buffer.concat(ch).toString("utf8").slice(0, 200) }));
          });
          q.on("error", (e) => res({ error: e.message }));
          q.end(body);
        }), "R1");
        const hosts = r.probe.entries.map((e) => e.host);
        row("R1", r.refused && hosts.some((h) => /soundcloud\.com/.test(h)), { refusals: hosts, answer: r.value });
      },
      assert: pageThere },
    { id: "G-R2", kind: "page", profile: "typical", layers: ["core"],
      async enter(win) {
        win.filter.setRoutine(routes.ROUTINE.filter((x) => x.key !== "POST /api/refresh"));
        try {
          const r = await ledger.probe("unrouted", "/api/refresh", () => win.js(`return api('/api/refresh', {}).then(() => 'answered', () => 'failed')`), "R2");
          row("R2", r.refused && r.value === "failed", { value: r.value, refusals: r.probe.entries.map((e) => e.path) });
        } finally { win.filter.setRoutine(routes.ROUTINE); }
      },
      assert: pageThere },
  ],
  missing: [],
};
