/* Offline checks of the notification list (src/notices.ts, GET / POST /api/notices).
 *
 *   npm run test:notices
 *
 * Fresh states in temp folders; every https request is answered by a stand-in fetch, none leaves the
 * computer; audio is synthetic. */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
// the server part must never find this computer's rekordbox
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-notices-"));
process.env.DJHQ_RB_DB = path.join(tmp, "no-rekordbox", "master.db");
const core = require("../dist/core");
const notices = require("../dist/notices");

let failed = 0, passed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  });
}
const folder = (name) => { const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); return d; };
const open = (dir) => notices.init(dir, core.writeFileAtomic);

// ---------------- the store ----------------

test("entries survive a second init, newest first, ids go on counting", () => {
  const d = folder("survive");
  open(d);
  assert.deepStrictEqual(notices.list(), { rev: 0, unread: 0, items: [] });
  notices.add({ kind: "moved_in", tone: "ok", vars: { n: 1 }, items: [{ text: "A - B" }] });
  notices.add({ kind: "sc_gone", tone: "warn", vars: { n: 2, playlist: "Warm up" } });
  open(d);
  const l = notices.list();
  assert.deepStrictEqual([l.rev, l.unread, l.items.map((n) => n.kind)], [2, 2, ["sc_gone", "moved_in"]]);
  assert.deepStrictEqual(l.items[1].items, [{ text: "A - B" }]);
  notices.add({ kind: "task", read: true });
  assert.deepStrictEqual([notices.list().items[0].id, notices.summary()], [3, { rev: 3, unread: 2 }]);
});

test("a new entry with a key replaces the one of that key", () => {
  open(folder("key"));
  notices.add({ kind: "moved_in", key: "one", vars: { n: 1 } });
  notices.add({ kind: "sc_gone" });
  notices.add({ kind: "moved_in", key: "one", vars: { n: 2 } });
  assert.deepStrictEqual(notices.list().items.map((n) => [n.kind, n.vars.n]), [["moved_in", 2], ["sc_gone", undefined]]);
});

test("at most 200 entries and 100 items each, every string cut to 300 characters", () => {
  const d = folder("caps");
  open(d);
  for (let i = 0; i < 205; i++) notices.add({ kind: "task", vars: { i } });
  assert.deepStrictEqual([notices.list().items.length, notices.list().items[0].vars.i, notices.list().items[199].vars.i], [200, 204, 5]);
  const long = "x".repeat(900);
  notices.add({ kind: "sc_gone", vars: { playlist: long }, items: Array.from({ length: 130 }, () => ({ text: long, note: long, find: long, lib: "lib1" })) });
  open(d);
  const n = notices.list().items[0];
  assert.deepStrictEqual([n.items.length, n.more], [100, 30]);
  assert.deepStrictEqual([n.vars.playlist.length, n.items[0].text.length, n.items[0].note.length, n.items[0].find.length], [300, 300, 300, 300]);
});

test("an invalid entry is dropped without an error and changes nothing", () => {
  open(folder("invalid"));
  for (const bad of [null, {}, { kind: "Bad kind" }, { kind: "9x" }, { kind: "task", vars: { a: {} } }, { kind: "task", vars: [1] },
    { kind: "task", tone: "loud" }, { kind: "task", items: "x" }, { kind: "task", items: [{}] }, { kind: "task", items: [{ text: "a", mark: "?" }] }])
    notices.add(bad);
  assert.deepStrictEqual(notices.list(), { rev: 0, unread: 0, items: [] });
});

test("a damaged or foreign notices.json starts empty", () => {
  const d = folder("damaged");
  for (const text of ["{", "[1,2]", '{"items": 5}', "null"]) {
    fs.writeFileSync(path.join(d, "notices.json"), text);
    open(d);
    assert.deepStrictEqual(notices.list(), { rev: 0, unread: 0, items: [] }, text);
  }
  notices.add({ kind: "sc_gone" });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(d, "notices.json"), "utf8")).items.length, 1);
});

test("a write that fails never breaks the action it belongs to", () => {
  const log = console.error;
  console.error = () => {};
  try {
    notices.init(folder("nowrite"), () => { throw new Error("disk full"); });
    notices.add({ kind: "sc_gone" });
    assert.strictEqual(notices.summary().unread, 1);
  } finally { console.error = log; }
});

test("op: read, drop and clear; one that changes nothing keeps rev; anything else is refused", () => {
  open(folder("op"));
  notices.add({ kind: "sc_gone" });
  notices.add({ kind: "moved_in" });
  assert.deepStrictEqual([notices.op({ op: "read" }).unread, notices.summary().rev], [0, 3]);
  assert.strictEqual(notices.op({ op: "read" }).rev, 3);
  assert.strictEqual(notices.op({ op: "drop", id: 99 }).rev, 3);
  assert.deepStrictEqual(notices.op({ op: "drop", id: 1 }).items.map((n) => n.id), [2]);
  assert.deepStrictEqual([notices.op({ op: "clear" }).items, notices.summary().rev], [[], 5]);
  assert.strictEqual(notices.op({ op: "clear" }).rev, 5);
  const added = notices.op({ op: "add", kind: "task", tone: "fail", vars: { label: "Convert", result: "Failed" } });
  assert.deepStrictEqual([added.unread, added.items[0].read, added.items[0].tone], [0, true, "fail"]);
  for (const bad of [{}, { op: "add", kind: "sc_gone" }, { op: "burn" }, null])
    assert.throws(() => notices.op(bad), (e) => e.code === "bad_request", JSON.stringify(bad));
});

// ---------------- the server ----------------

async function serverChecks() {
  const { startServer } = require("../dist/server");
  const data = folder("server");
  const server = await startServer({ dataDir: data, port: 0 });
  const port = server.address().port;
  /** every view lists the downloads folder: an empty one of the test's own, never this computer's */
  core.STATE.inbox_dir = folder("server-downloads");
  const call = async (method, route, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${route}`, method === "POST"
      ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) } : {});
    return { status: r.status, body: await r.json() };
  };
  const run = async (name, fn) => {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  };
  try {
    await run("POST /api/notices: the page's own task report is stored read; another kind is refused", async () => {
      const r = await call("POST", "/api/notices", { op: "add", kind: "task", vars: { label: "Convert" } });
      assert.deepStrictEqual([r.status, r.body.unread, r.body.items.length], [200, 0, 1], JSON.stringify(r.body));
      const no = await call("POST", "/api/notices", { op: "add", kind: "sc_gone" });
      assert.deepStrictEqual([no.status >= 400, no.body.code], [true, "bad_request"], JSON.stringify(no.body));
      assert.strictEqual((await call("GET", "/api/notices")).body.items.length, 1);
    });
    await run("GET /api/state carries the list's rev and unread count", async () => {
      notices.add({ kind: "sc_gone", tone: "warn" });
      const v = (await call("GET", "/api/state")).body;
      assert.deepStrictEqual(v.notices, notices.summary());
      assert.strictEqual(v.notices.unread, 1);
      await call("POST", "/api/notices", { op: "read" });
      assert.strictEqual((await call("GET", "/api/state")).body.notices.unread, 0);
    });
  } finally {
    server.close();
    core.shutdown();
  }
}

(async () => {
  for (const run of pending) await run();
  await serverChecks();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
  catch { console.log("(temp folder left: " + tmp + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
