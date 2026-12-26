/* Offline checks of where the app looks for its own updates (src/updatefeed.ts, src/updater.ts):
 * Banneh/dj-hq first, the old Banneh/playlist-app when dj-hq can't answer, DJHQ_UPDATE_FEED alone.
 *
 *   npm run test:updater
 *
 * No network and no Electron: `electron` and `electron-updater` are stand-ins injected through
 * require, the stand-in updater behaves like electron-updater's AppUpdater (emits "error" and then
 * rejects when a feed fails; emits "update-available" / "update-not-available" when one answers). */
const assert = require("assert");
const EventEmitter = require("events");
const Module = require("module");
const path = require("path");
const feeds = require("../dist/updatefeed");

let failed = 0, passed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }

/** a stand-in AppUpdater; `answers` maps "owner/repo" (or the generic url) to a version string, or
 *  to an Error the check fails with */
function fakeUpdater(answers, current = "3.8.0") {
  const au = new EventEmitter();
  au.asked = [];
  au.feed = null;
  au.setFeedURL = (o) => { au.feed = o; };
  au.checkForUpdates = async () => {
    const f = au.feed;
    const key = f ? (f.provider === "github" ? `${f.owner}/${f.repo}` : f.url) : "(app-update.yml)";
    au.asked.push(key);
    au.emit("checking-for-update");
    await new Promise((r) => setImmediate(r));
    const a = key in answers ? answers[key] : new Error("HttpError: 404 Not Found");
    if (a instanceof Error) { au.emit("error", a); throw a; }
    const info = { version: a };
    if (a !== current) au.emit("update-available", info); else au.emit("update-not-available", info);
    return { updateInfo: info, isUpdateAvailable: a !== current };
  };
  au.quitAndInstall = () => { au.installed = true; };
  return au;
}

/** src/updater.ts createUpdater with stand-in electron + electron-updater */
function loadUpdater(au, env = {}, beforeInstall = async () => {}, installFailed = () => {}) {
  const orig = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === "electron") return { app: { isPackaged: true } };
    if (req === "electron-updater") return { autoUpdater: au };
    return orig.call(this, req, parent, isMain);
  };
  const saved = { ...process.env };
  Object.assign(process.env, env);
  const file = require.resolve("../dist/updater");
  delete require.cache[file];
  try { return require(file).createUpdater(beforeInstall, installFailed); }
  finally {
    Module._load = orig;
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

/** console.log/console.error lines while fn runs */
async function captured(fn) {
  const lines = [], log = console.log, err = console.error;
  console.log = (...a) => lines.push(a.join(" "));
  console.error = (...a) => lines.push("ERR " + a.map(String).join(" "));
  try { return { out: await fn(), lines }; } finally { console.log = log; console.error = err; }
}

const DJHQ = "Banneh/dj-hq", OLD = "Banneh/playlist-app";

// ---------------- updatefeed.ts ----------------
test("feeds: dj-hq first, playlist-app as the fallback", () => {
  assert.deepStrictEqual(feeds.feedsFor(""), [
    { provider: "github", owner: "Banneh", repo: "dj-hq" },
    { provider: "github", owner: "Banneh", repo: "playlist-app" },
  ]);
  assert.strictEqual(feeds.LEGACY_FEED.repo, "playlist-app");
});
test("feeds: DJHQ_UPDATE_FEED is the only feed (no GitHub fallback)", () => {
  assert.deepStrictEqual(feeds.feedsFor("http://127.0.0.1:9000/"), [{ provider: "generic", url: "http://127.0.0.1:9000/" }]);
});
test("feeds: package.json publishes where the app looks first", () => {
  const pkg = require("../package.json");
  assert.strictEqual(pkg.build.publish.owner, feeds.PRIMARY_FEED.owner);
  assert.strictEqual(pkg.build.publish.repo, feeds.PRIMARY_FEED.repo);
  assert.match(pkg.repository.url, /github\.com\/Banneh\/dj-hq\.git$/);
});
test("checkFeeds: the primary answers → no fallback", async () => {
  const au = fakeUpdater({ [DJHQ]: "3.9.0", [OLD]: "3.9.0" });
  const logs = [], quiet = [];
  const r = await feeds.checkFeeds(au, feeds.feedsFor(""), { quiet: (q) => quiet.push(q), log: (m) => logs.push(m) });
  assert.deepStrictEqual(au.asked, [DJHQ]);
  assert.strictEqual(r.feed.repo, "dj-hq");
  assert.strictEqual(r.result.updateInfo.version, "3.9.0");
  assert.deepStrictEqual(quiet, [true, false]);
  assert.ok(logs.some((l) => /checked github Banneh\/dj-hq: latest 3\.9\.0/.test(l)), logs.join("\n"));
});
test("checkFeeds: 'up to date' from the primary is an answer too", async () => {
  const au = fakeUpdater({ [DJHQ]: "3.8.0", [OLD]: "3.9.0" });
  const r = await feeds.checkFeeds(au, feeds.feedsFor(""), { quiet() {}, log() {} });
  assert.deepStrictEqual(au.asked, [DJHQ]);
  assert.strictEqual(r.result.isUpdateAvailable, false);
});
test("checkFeeds: the primary fails → the fallback, quietly", async () => {
  const au = fakeUpdater({ [DJHQ]: new Error("Cannot find latest-mac.yml in the latest release artifacts"), [OLD]: "3.9.0" });
  const logs = [], seen = [];
  let quiet = false;
  au.on("error", () => seen.push(quiet));
  const r = await feeds.checkFeeds(au, feeds.feedsFor(""), { quiet: (q) => { quiet = q; }, log: (m) => logs.push(m) });
  assert.deepStrictEqual(au.asked, [DJHQ, OLD]);
  assert.strictEqual(r.feed.repo, "playlist-app");
  assert.deepStrictEqual(seen, [true], "the primary's error came while quiet");
  assert.strictEqual(quiet, false);
  assert.ok(logs.some((l) => /Banneh\/dj-hq failed: Cannot find latest-mac\.yml.*trying the next feed/.test(l)), logs.join("\n"));
  assert.ok(logs.some((l) => /checked github Banneh\/playlist-app \(fallback\): latest 3\.9\.0/.test(l)), logs.join("\n"));
});
test("checkFeeds: both fail → rejects with the fallback's error, which is not quiet", async () => {
  const au = fakeUpdater({ [DJHQ]: new Error("net::ERR_INTERNET_DISCONNECTED"), [OLD]: new Error("HttpError: 404") });
  const seen = [];
  let quiet = false;
  au.on("error", () => seen.push(quiet));
  await assert.rejects(feeds.checkFeeds(au, feeds.feedsFor(""), { quiet: (q) => { quiet = q; }, log() {} }), /HttpError: 404/);
  assert.deepStrictEqual(seen, [true, false]);
});
test("checkFeeds: a single feed (fallback dropped / test feed) fails loudly", async () => {
  const url = "http://127.0.0.1:9000/";
  const au = fakeUpdater({ [url]: new Error("ECONNREFUSED") });
  const seen = [];
  let quiet = false;
  au.on("error", () => seen.push(quiet));
  await assert.rejects(feeds.checkFeeds(au, feeds.feedsFor(url), { quiet: (q) => { quiet = q; }, log() {} }), /ECONNREFUSED/);
  assert.deepStrictEqual(au.asked, [url]);
  assert.deepStrictEqual(seen, [false]);
});

// ---------------- updater.ts (createUpdater) with the stand-ins ----------------
test("updater: dj-hq has the release → downloading from dj-hq, state as before", async () => {
  const au = fakeUpdater({ [DJHQ]: "3.9.0" });
  const { out: up } = await captured(() => loadUpdater(au));
  assert.ok(up && up.status().supported);
  assert.strictEqual(au.allowPrerelease, false);
  assert.strictEqual(au.autoDownload, true);
  const { out: s, lines } = await captured(() => up.check());
  assert.deepStrictEqual(au.asked, [DJHQ]);
  assert.strictEqual(s.state, "downloading");
  assert.strictEqual(s.version, "3.9.0");
  assert.ok(lines.some((l) => /\[update\] checked github Banneh\/dj-hq/.test(l)), lines.join("\n"));
  au.emit("update-downloaded", { version: "3.9.0" });
  assert.strictEqual(up.status().state, "ready");
});
test("updater: dj-hq fails → playlist-app, and no error reaches the page", async () => {
  const au = fakeUpdater({ [DJHQ]: new Error("HttpError: 404 Not Found"), [OLD]: "3.9.0" });
  const { out: up } = await captured(() => loadUpdater(au));
  const { out: s, lines } = await captured(() => up.check());
  assert.deepStrictEqual(au.asked, [DJHQ, OLD]);
  assert.strictEqual(s.state, "downloading");
  assert.strictEqual(s.error, undefined);
  assert.ok(!lines.some((l) => l.startsWith("ERR")), "the quiet failure is logged, not reported: " + lines.join("\n"));
  assert.ok(lines.some((l) => /playlist-app \(fallback\)/.test(l)), lines.join("\n"));
});
test("updater: up to date on dj-hq → none", async () => {
  const au = fakeUpdater({ [DJHQ]: "3.8.0" });
  const { out: up } = await captured(() => loadUpdater(au));
  const { out: s } = await captured(() => up.check());
  assert.strictEqual(s.state, "none");
});
test("updater: both feeds fail → error state with the fallback's message", async () => {
  const au = fakeUpdater({ [DJHQ]: new Error("ENOTFOUND github.com"), [OLD]: new Error("ENOTFOUND github.com (old)") });
  const { out: up } = await captured(() => loadUpdater(au));
  const { out: s } = await captured(() => up.check());
  assert.strictEqual(s.state, "error");
  assert.match(s.error, /\(old\)/);
  // the next check starts at dj-hq again
  au.asked.length = 0;
  await captured(() => up.check());
  assert.deepStrictEqual(au.asked, [DJHQ, OLD]);
});
test("updater: DJHQ_UPDATE_FEED → only the generic feed", async () => {
  const url = "http://127.0.0.1:9000/";
  const au = fakeUpdater({ [url]: "3.9.0" });
  const { out: up } = await captured(() => loadUpdater(au, { DJHQ_UPDATE_FEED: url }));
  const { out: s } = await captured(() => up.check());
  assert.deepStrictEqual(au.asked, [url]);
  assert.strictEqual(s.state, "downloading");
});
test("updater: install only when ready", async () => {
  const au = fakeUpdater({ [DJHQ]: "3.9.0" });
  const { out: up } = await captured(() => loadUpdater(au));
  assert.strictEqual(up.install(), false);
  await captured(() => up.check());
  au.emit("update-downloaded", { version: "3.9.0" });
  assert.strictEqual(up.install(), true);
});
test("updater: what the page holds back is saved before the windows close, and an update goes on without it", async () => {
  for (const fail of [false, true]) {
    const au = fakeUpdater({ [DJHQ]: "3.9.0" }), log = [];
    au.quitAndInstall = () => log.push("install");
    const save = async () => { await new Promise((r) => setTimeout(r, 20)); log.push("saved"); if (fail) throw new Error("no page"); };
    const { out: up } = await captured(() => loadUpdater(au, {}, save));
    await captured(() => up.check());
    au.emit("update-downloaded", { version: "3.9.0" });
    up.install();
    await new Promise((r) => setTimeout(r, 400));
    assert.deepStrictEqual(log, ["saved", "install"]);
  }
});
test("updater: an install that fails or throws is said, so the app saves its edits again next time", async () => {
  for (const how of ["error", "throw"]) {
    const au = fakeUpdater({ [DJHQ]: "3.9.0" });
    au.quitAndInstall = () => { if (how === "throw") throw new Error("no installer"); au.emit("error", new Error("could not install")); };
    let failed = 0;
    const { out: up } = await captured(() => loadUpdater(au, {}, async () => {}, () => failed++));
    await captured(() => up.check());
    au.emit("update-downloaded", { version: "3.9.0" });
    await captured(async () => { up.install(); await new Promise((r) => setTimeout(r, 400)); });
    assert.strictEqual(failed, 1, how);
  }
});

// ---------------- pageflush.ts: the page's edits before the window goes ----------------
const { createPageFlush } = require("../dist/pageflush");
/** a page that saves when `done()` is called, and what was held back or asked again */
function page(ms) {
  const log = [];
  let done;
  const flush = createPageFlush(() => new Promise((r) => { log.push("asked"); done = () => { log.push("saved"); r(); }; }), ms);
  const event = (name) => ({ preventDefault: () => log.push("held " + name) });
  return { flush, log, done: () => done(), close: () => flush.close(event("close"), () => log.push("close")),
    quit: () => flush.quit(event("quit"), () => log.push("after"), () => log.push("quit")) };
}
const tick = () => new Promise((r) => setTimeout(r, 10));

test("page flush: a second close or quit while the page saves does not cut it short", async () => {
  const c = page();
  c.close(); await tick(); c.close(); await tick();
  assert.deepStrictEqual(c.log, ["held close", "asked", "held close"]);
  c.done(); await tick();
  assert.deepStrictEqual(c.log.slice(3), ["saved", "close", "close"]);
  c.close();
  assert.strictEqual(c.log.length, 6, "a close after the save goes through");
  const q = page();
  q.quit(); await tick(); q.quit(); q.close(); await tick();
  assert.deepStrictEqual(q.log, ["held quit", "asked", "held quit", "held close"]);
  q.done(); await tick();
  assert.deepStrictEqual(q.log.slice(4).sort(), ["after", "close", "quit", "saved"]);
  q.quit();
  assert.strictEqual(q.log.length, 8, "the quit asked again goes through");
});
test("page flush: a page that never answers holds a close and a quit no longer than the limit", async () => {
  const c = page(30);
  c.close(); c.quit();
  await new Promise((r) => setTimeout(r, 80));
  assert.deepStrictEqual(c.log, ["held close", "held quit", "asked", "close", "after", "quit"]);
});
test("page flush: after an update that did not install, the next close asks the page again", async () => {
  const c = page();
  const update = c.flush.flush(); await tick(); c.done(); await update;
  c.flush.again();
  c.close(); await tick();
  assert.deepStrictEqual(c.log, ["asked", "saved", "held close", "asked"]);
  c.done();
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
