#!/usr/bin/env node
/* Data of DJ HQ 3.10 and collections without a playlist, over headless servers:
 *
 *   - a 3.10-shaped database with playlists opens on the same data, and nothing new is written into it;
 *   - a collection without a playlist keeps its records;
 *   - configuration files: one of 3.10 and one without a playlist import as they are;
 *   - two computers on a pretend cloud drive (scripts/lib/fake-cloud.js): the SoundCloud switch is
 *     shared, and a computer without a playlist never takes another's playlists away;
 *   - with --with-3x, the released 3.10.2 (built from its tag into a temp folder) runs beside this
 *     build: on the same database, and on the same sync folder.
 *
 * Only temp folders and synthetic sine files; the servers get no network at all. Run:
 * npm run test:migration (builds first), or `node scripts/test-migration.js --with-3x` after a build.
 * KEEP=1 keeps the temp folder; DJHQ_SYNC_LOG=1 shows the servers' output. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const cp = require("child_process");
const assert = require("assert");
const { DatabaseSync } = require("node:sqlite");
const ffmpeg = require("ffmpeg-static");
const { FakeCloud } = require("./lib/fake-cloud");

const ROOT = path.resolve(__dirname, "..");
const D = require(path.join(ROOT, "dist/syncdir.js"));
const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "djhq-migration-")));
const WITH_3X = process.argv.includes("--with-3x");
const OLD_TAG = "v3.10.2";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- music and data ----------------

const NAMES = ["Glass Lantern - Amber Tide", "Glass Lantern - Cobalt Orchard", "Glass Lantern - Paper Comet"];
/** a folder of synthetic sine files under these names (`sub`: they sit in this folder inside it) */
function music(who, names = NAMES, sub = "") {
  const d = path.join(T, "music-" + who);
  fs.mkdirSync(path.join(d, sub), { recursive: true });
  names.forEach((n, i) => {
    const r = cp.spawnSync(ffmpeg, ["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", `sine=f=${220 + i * 55}:d=2`,
                                    "-y", path.join(d, sub, n + ".mp3")]);
    assert.strictEqual(r.status, 0, String(r.stderr));
  });
  return d;
}
const track = (id, title) => ({ id, title, user: "Glass Lantern", pub_artist: "Glass Lantern", dur: 2000,
                                url: "https://soundcloud.com/example/t" + id, art: "", added: 0 });
const library = (id, uid, slug, ids) => {
  const url = "https://soundcloud.com/example/sets/" + slug;
  return { id, uid, dir: "", url, playlist: { title: slug, url, tracks: ids.map((n) => track(n, "Track " + n)) }, seen_mark: 1000, acq_init: true };
};
const U_ROOT = "aaaaaaaaaaaa0001", LIB_1 = "a1a1a1a1a1a1a1a1", LIB_2 = "b2b2b2b2b2b2b2b2";
/** the records DJ HQ keeps by track id and by file */
function records(dir, sub = "") {
  const f = (i) => path.join(dir, sub, NAMES[i] + ".mp3");
  return {
    overrides: { 1002: "have" },
    edits: { 1001: { artist: "Glass Lantern", title: "Amber Tide (edit)" }, ["x:" + f(2)]: { artist: "Glass Lantern", title: "Paper Comet (edit)" } },
    assigned: { 1001: f(0) },
    by_hand: { 1001: true },
    na: { 2001: { sig: "", at: 5 } },
    no_sc: { ["x:" + f(1)]: { at: 7 } },
    found: { ["x:" + f(2)]: { id: 9001, url: "https://soundcloud.com/example/t9001", title: "Paper Comet", user: "Glass Lantern", dur: 2000 } },
  };
}
/** the state of a 3.10 user with two playlists, the second one open */
const state310 = (dir, sub = "") => ({
  collection: { roots: [{ id: "r1", uid: U_ROOT, path: dir, subfolders: true }] },
  libraries: [library("lib1", LIB_1, "one", [1001, 1002, 1003]), library("lib2", LIB_2, "two", [2001, 2002])],
  active: "lib2", settings: { key_format: "camelot" }, ...records(dir, sub),
});
const stateEmpty = (dir, sub = "") => ({
  collection: { roots: [{ id: "r1", uid: U_ROOT, path: dir, subfolders: true }] },
  libraries: [], active: null, settings: {},
  edits: { ["x:" + path.join(dir, sub, NAMES[2] + ".mp3")]: { artist: "Glass Lantern", title: "Paper Comet (edit)" } },
  no_sc: records(dir, sub).no_sc, found: records(dir, sub).found,
});
let dataN = 0;
/** a data folder, with this state.json to start from (none: a fresh install) */
function dataDir(state) {
  const d = path.join(T, "data-" + ++dataN);
  fs.mkdirSync(path.join(T, "downloads"), { recursive: true });
  fs.mkdirSync(d, { recursive: true });
  // the downloads folder is a temp one: the real one is never looked at
  if (state) fs.writeFileSync(path.join(d, "state.json"), JSON.stringify({ inbox_dir: path.join(T, "downloads"), ...state }));
  return d;
}

// ---------------- the servers ----------------

// no server of this test reaches the network
const OFFLINE = path.join(T, "offline.js");
fs.writeFileSync(OFFLINE, `const real = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  const host = new URL(typeof u === "string" ? u : u.url || String(u)).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error("offline test: " + host);
  return real(u, o);
};\n`);

const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.unref(); s.on("error", rej);
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
});
const SERVERS = new Set();
/** a headless DJ HQ of `app` (this build, or the old one) on a data folder; `cloud`: {replica, hang, name} */
async function start(app, data, cloud) {
  const port = await freePort();
  const home = path.join(T, "home");
  fs.mkdirSync(home, { recursive: true });
  const env = {
    ...process.env, HOME: home, USERPROFILE: home,
    DJHQ_DATA_DIR: data, DJHQ_PORT: String(port),
    DJHQ_RB_DB: path.join(T, "no-rekordbox", "master.db"),   // never the real rekordbox library
    DJHQ_CLOUD_ROOTS: JSON.stringify(cloud ? [{ provider: "gdrive", path: cloud.replica, label: "My Drive" }] : []),
    ...(cloud ? {
      DJHQ_SYNC_MACHINE_NAME: cloud.name, DJHQ_SYNC_TEST_HANG_FILE: cloud.hang,
      DJHQ_SYNC_DEBOUNCE_MS: "250", DJHQ_SYNC_MAX_WAIT_MS: "1500", DJHQ_SYNC_POLL_MS: "350", DJHQ_SYNC_WATCH_MS: "150",
      DJHQ_SYNC_TIMEOUT_MS: "700", DJHQ_SYNC_GRACE_MS: "5000", DJHQ_SYNC_COPY_GRACE_MS: "2500",
      DJHQ_SYNC_BACKUP_EVERY_MS: "0", DJHQ_SYNC_LIST_TTL_MS: "100",
    } : {}),
  };
  const p = cp.spawn(process.execPath, ["-r", OFFLINE, path.join(app, "dist", "server.js")], { env, stdio: ["ignore", "pipe", "pipe"] });
  const s = { port, p, log: [], exited: false, data };
  const keep = (d) => {
    for (const line of String(d).split(/\r?\n/)) if (line.trim()) {
      s.log.push(line); if (s.log.length > 200) s.log.shift();
      if (process.env.DJHQ_SYNC_LOG) console.log(`  [${path.basename(data)}] ${line}`);
    }
  };
  p.stdout.on("data", keep);
  p.stderr.on("data", keep);
  p.on("exit", () => { s.exited = true; });
  SERVERS.add(s);
  for (let i = 0; i < 300; i++) {
    if (s.exited) throw new Error(`the server exited at start:\n${s.log.slice(-20).join("\n")}`);
    try { if ((await fetch(`http://127.0.0.1:${port}/api/app`)).ok) return s; } catch { /* not up yet */ }
    await sleep(50);
  }
  throw new Error("the server did not start:\n" + s.log.slice(-20).join("\n"));
}
async function stop(s) {
  if (!s.exited) {
    s.p.kill("SIGTERM");
    for (let i = 0; i < 200 && !s.exited; i++) await sleep(50);
    if (!s.exited) s.p.kill("SIGKILL");
    for (let i = 0; i < 40 && !s.exited; i++) await sleep(50);
  }
  SERVERS.delete(s);
}
async function api(s, url, body) {
  const r = await fetch(`http://127.0.0.1:${s.port}${url}`, body === undefined ? {}
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { j = { text }; }
  return Object.assign(j && typeof j === "object" && !Array.isArray(j) ? j : { value: j }, { http: r.status });
}
const ok = async (s, url, body) => {
  const r = await api(s, url, body);
  assert.strictEqual(r.http, 200, `${url}: ${JSON.stringify(r).slice(0, 600)}`);
  return r;
};
/** the saved data as it is */
const raw = (s) => ok(s, "/api/state/raw");
const exported = async (s) => (await fetch(`http://127.0.0.1:${s.port}/api/config/export`)).text();

/** the parts of a saved state that must not change by being opened */
const kept = (st) => ({
  libraries: st.libraries.map((l) => ({ id: l.id, uid: l.uid, url: l.url, tracks: l.playlist.tracks.map((t) => t.id), seen_mark: l.seen_mark })),
  active: st.active,
  roots: st.collection.roots.map((r) => ({ uid: r.uid, path: r.path })),
  overrides: st.overrides, edits: st.edits, assigned: st.assigned, by_hand: st.by_hand, na: st.na, no_sc: st.no_sc, found: st.found,
});
/** every file record as "file name -> value", so two folders compare */
const byName = (map) => Object.fromEntries(Object.entries(map || {}).map(([k, v]) => [k.startsWith("x:") ? "x:" + path.basename(k) : k, v]));
const quickCheck = (data) => {
  const db = new DatabaseSync(path.join(data, "djhq.db"), { readOnly: true });
  try { assert.strictEqual(db.prepare("PRAGMA quick_check").get().quick_check, "ok"); } finally { db.close(); }
};

// ---------------- the steps ----------------

let passed = 0, failed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log("ok   " + name); }
  catch (e) {
    failed++;
    console.log("FAIL " + name + "\n     " + String((e && e.stack) || e).split("\n").join("\n     "));
  } finally {
    for (const s of [...SERVERS]) if (!s.shared) await stop(s);
  }
}

/** a database of 3.10 shape opened by this build: the same data, twice */
async function opensTheSame(data, before) {
  for (let turn = 0; turn < 2; turn++) {
    const s = await start(ROOT, data);
    const v = await ok(s, "/api/state");
    assert.strictEqual(v.scope, "playlist");
    const st = await raw(s);
    assert.deepStrictEqual(kept(st), before);
    assert.ok(!("sc_enabled" in (st.settings || {})), "no sc_enabled is written");
    const set = await ok(s, "/api/settings", {});
    assert.strictEqual(set.sc_enabled ?? set.settings?.sc_enabled, true, "no stored value means on");
    await stop(s);
  }
  quickCheck(data);
}
/** plan and apply an exported configuration on a data folder, the roots mapped to `dirs` */
async function importConfig(s, text, dirs, extra = {}) {
  const plan = await ok(s, "/api/config/import/plan", { text });
  return ok(s, "/api/config/import/apply", { plan: plan.plan, roots: dirs, ...extra });
}

// ---------------- two computers on one sync folder ----------------

/** a pretend cloud drive with computers A and B, each with its app, data and music */
async function world(tag, A, B) {
  const cloud = new FakeCloud(path.join(T, "cloud-" + tag), ["A", "B"], { tick: 30, replica: { delay: [10, 80] } });
  cloud.start();
  const w = { cloud, servers: {} };
  for (const [n, c] of [["A", A], ["B", B]]) {
    w.servers[n] = await start(c.app, c.data, { replica: cloud.replica(n), hang: cloud.hangFile(n), name: "Computer-" + n });
    w.servers[n].shared = true;
  }
  w.folder = (n) => path.join(cloud.replica(n), "DJ HQ Sync");
  w.end = async () => {
    for (const s of Object.values(w.servers)) await stop(s);
    await cloud.stop();
  };
  return w;
}
async function waitFor(what, fn, ms = 40000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < ms) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    await sleep(120);
  }
  throw new Error(`timed out waiting for ${what} (last: ${last instanceof Error ? last.stack : JSON.stringify(last)})`);
}
/** the cloud carried everything, both computers are done and `extra` holds, three times in a row */
async function settle(w, what, extra = async () => true) {
  let n = 0;
  await waitFor(what, async () => {
    let done = w.cloud.idle();
    for (const s of Object.values(w.servers)) {
      if (!done) break;
      const st = await ok(s, "/api/sync/status");
      if (st.enabled && (st.syncing || st.pending || !["synced", "conflicts"].includes(st.state))) done = false;
    }
    done = done && !!(await extra());
    n = done ? n + 1 : 0;
    return n >= 3;
  });
}
const SCOPE = { settings: true, playlists: true, files: true };
const enable = (w) => ok(w.servers.A, "/api/sync/enable", { folder: w.cloud.replica("A"), scope: SCOPE, private_links: "declined" });
async function join(w, root) {
  const folder = w.cloud.replica("B");
  await waitFor("the folder on B", async () => {
    const c = await api(w.servers.B, "/api/sync/check", { folder });
    return c.ok && c.profile;
  });
  const plan = await waitFor("the join plan", async () => {
    const p = await api(w.servers.B, "/api/sync/join/plan", { folder });
    return p.http === 200 && p.roots.length && p;
  });
  return ok(w.servers.B, "/api/sync/join/apply", { folder, roots: { [plan.roots[0].uid]: root }, files: {}, scope: SCOPE,
                                                    private_links: "declined", bulk: "ask" });
}
const libUids = async (s) => (await raw(s)).libraries.map((l) => l.uid).sort();
const folderDoc = async (w, n, doc) => {
  const r = await D.readDoc(w.folder(n), doc, { timeoutMs: 2000 });
  return r.state === "ok" ? r.env : null;
};
const conflicts = async (s) => (await ok(s, "/api/sync/conflicts")).items || [];
async function formatIs310(w) {
  const m = (await D.readManifest(w.folder("A"))).manifest;
  assert.deepStrictEqual([m.format_version, m.min_reader, m.min_writer], [1, 1, 1]);
  assert.strictEqual((await folderDoc(w, "A", "shared/settings")).format_version, 1);
}

// ---------------- the old release ----------------

function build3x() {
  const dir = path.join(T, "3x");
  fs.mkdirSync(dir);
  const tar = path.join(T, "3x.tar");
  cp.execFileSync("git", ["-C", ROOT, "archive", "-o", tar, OLD_TAG]);
  cp.execFileSync("tar", ["-xf", tar, "-C", dir]);
  fs.symlinkSync(fs.realpathSync(path.join(ROOT, "node_modules")), path.join(dir, "node_modules"), "junction");
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", dir], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `${OLD_TAG} does not compile:\n${r.stdout}${r.stderr}`);
  return dir;
}

// ---------------- the run ----------------

async function main() {
  const dir = music("base");

  await step("a 3.10-shaped database with playlists opens on the same data, without sc_enabled", async () => {
    const data = dataDir(state310(dir));
    const before = kept(state310(dir));
    await opensTheSame(data, before);
  });

  await step("a folder with a TIDAL playlist: it is kept as it is, its ids stay text on disk, the SoundCloud ids stay numbers", async () => {
    const td = { id: "lib3", uid: "c4c4c4c4c4c4c4c4", dir: "", url: "https://tidal.com/browse/playlist/abc-1", source: "tidal", seen_mark: 1000,
                 playlist: { title: "td", url: "https://tidal.com/browse/playlist/abc-1",
                             tracks: [{ id: "tidal:123456789012345678901", title: "Made-up", user: "Kora Lind", pub_artist: "Kora Lind", dur: 200, url: "https://tidal.com/browse/track/123456789012345678901", art: "", added: 0 }] } };
    const st0 = state310(dir);
    const data = dataDir({ ...st0, libraries: [...st0.libraries, td] });
    const before = kept(st0);
    for (let turn = 0; turn < 2; turn++) {
      const s = await start(ROOT, data);
      await ok(s, "/api/state");
      await ok(s, "/api/settings", { cue_view: turn ? "color" : "mono" });   // one save
      const st = await raw(s);
      assert.deepStrictEqual(kept({ ...st, libraries: st.libraries.filter((l) => l.source !== "tidal") }), before);
      assert.ok(st.libraries.some((l) => l.source === "tidal" && l.playlist.tracks[0].id === "tidal:123456789012345678901"), "the TIDAL playlist is kept");
      await stop(s);
    }
    const db = new DatabaseSync(path.join(data, "djhq.db"), { readOnly: true });
    try {
      assert.strictEqual(db.prepare("SELECT count(*) AS n FROM tracks WHERE lib_id IN ('lib1','lib2') AND json_type(data,'$.id') <> 'integer'").get().n, 0, "a SoundCloud track id is saved as a JSON number");
      assert.strictEqual(db.prepare("SELECT json_extract(data,'$.id') AS id FROM tracks WHERE lib_id = 'lib3'").get().id, "tidal:123456789012345678901");
    } finally { db.close(); }
    quickCheck(data);
  });

  await step("a 4.0-shaped folder with a YouTube playlist: SoundCloud ids stay numbers on disk, the previous release's rule", async () => {
    const yt = { id: "lib3", uid: "c3c3c3c3c3c3c3c3", dir: "", url: "https://www.youtube.com/playlist?list=PLmadeup", source: "youtube", seen_mark: 1000,
                 playlist: { title: "yt", url: "https://www.youtube.com/playlist?list=PLmadeup",
                             tracks: [{ id: "youtube:aaaaaaaaaa1", title: "Made-up", user: "Chan", pub_artist: null, dur: 200, url: "https://www.youtube.com/watch?v=aaaaaaaaaa1", art: "", added: 0 }] } };
    const st0 = state310(dir);
    const data = dataDir({ ...st0, libraries: [...st0.libraries, yt] });
    const before = kept(st0);
    for (let turn = 0; turn < 2; turn++) {
      const s = await start(ROOT, data);
      await ok(s, "/api/state");
      await ok(s, "/api/settings", { cue_view: turn ? "color" : "mono" });   // one save
      const st = await raw(s);
      assert.deepStrictEqual(kept({ ...st, libraries: st.libraries.filter((l) => l.source !== "youtube") }), before);
      assert.ok(st.libraries.some((l) => l.source === "youtube" && l.playlist.tracks[0].id === "youtube:aaaaaaaaaa1"), "the YouTube playlist is kept");
      await stop(s);
    }
    const db = new DatabaseSync(path.join(data, "djhq.db"), { readOnly: true });
    try {
      const bad = db.prepare("SELECT count(*) AS n FROM tracks WHERE lib_id IN ('lib1','lib2') AND json_type(data,'$.id') <> 'integer'").get().n;
      assert.strictEqual(bad, 0, "a SoundCloud track id is saved as a JSON number");
      assert.strictEqual(db.prepare("SELECT count(*) AS n FROM tracks WHERE lib_id IN ('lib1','lib2') AND typeof(track_id) <> 'integer'").get().n, 0);
      assert.strictEqual(db.prepare("SELECT json_extract(data,'$.id') AS id FROM tracks WHERE lib_id = 'lib3'").get().id, "youtube:aaaaaaaaaa1");
    } finally { db.close(); }
    quickCheck(data);
  });

  await step("a collection without a playlist keeps its records", async () => {
    const data = dataDir(stateEmpty(dir));
    for (let turn = 0; turn < 2; turn++) {
      const s = await start(ROOT, data);
      const v = await ok(s, "/api/state");
      assert.strictEqual(v.scope, "all");
      const st = await raw(s);
      assert.deepStrictEqual(st.libraries, []);
      for (const k of ["edits", "no_sc", "found"]) assert.deepStrictEqual(st[k], stateEmpty(dir)[k], k);
      await stop(s);
    }
    quickCheck(data);
  });

  await step("a 3.10 configuration file imports unchanged", async () => {
    const src = await start(ROOT, dataDir(state310(dir)));
    const text = await exported(src);
    assert.ok(!/sc_enabled/.test(text), "a file of 3.10 has no sc_enabled, and none is added");
    const before = await raw(src);
    await stop(src);
    const s = await start(ROOT, dataDir());
    await importConfig(s, text, [dir]);
    const st = await raw(s);
    assert.deepStrictEqual(st.libraries.map((l) => [l.uid, l.url, l.playlist.tracks.map((t) => t.id)]),
                           before.libraries.map((l) => [l.uid, l.url, l.playlist.tracks.map((t) => t.id)]));
    assert.strictEqual(st.libraries.find((l) => l.id === st.active).uid, LIB_2, "the same playlist is open");
    for (const k of ["overrides", "edits", "assigned", "by_hand", "na", "found"]) assert.deepStrictEqual(st[k], before[k], k);
    assert.ok(!("sc_enabled" in st.settings));
  });

  await step("a configuration without a playlist imports, with its per-file records and the SoundCloud switch", async () => {
    const src = await start(ROOT, dataDir(stateEmpty(dir)));
    await ok(src, "/api/settings", { sc_enabled: false });
    const text = await exported(src);
    const doc = JSON.parse(text);
    assert.deepStrictEqual(doc.libraries, []);
    assert.strictEqual(doc.format_version, 2);
    assert.strictEqual(Object.keys(doc.orphans.files).length, 1, "one file has both records");
    await stop(src);
    const there = music("moved");
    const s = await start(ROOT, dataDir());
    const v = await importConfig(s, text, [there]);
    assert.strictEqual(v.scope, "all");
    const st = await raw(s);
    assert.deepStrictEqual(st.libraries, []);
    assert.strictEqual(st.active, null);
    assert.strictEqual(st.settings.sc_enabled, false);
    for (const k of ["edits", "found"]) {
      assert.deepStrictEqual(byName(st[k]), byName(stateEmpty(dir)[k]), k);
      assert.ok(Object.keys(st[k]).every((key) => key.startsWith("x:" + there + path.sep)), k + " is under the new folder");
    }
    // a v1 file owns its folders through its playlists: without one it says nothing
    delete doc.collection;
    const bad = await api(s, "/api/config/import/plan", { text: JSON.stringify({ ...doc, format_version: 1 }) });
    assert.deepStrictEqual([bad.code, bad.vars && bad.vars.what], ["config_invalid", "libraries"], JSON.stringify(bad));
  });

  await step("two computers: the SoundCloud switch is shared, a computer without a playlist removes none; an import moves records and keys with its folder", async () => {
    // B keeps its files in a folder inside its root, A at the top: B knows A's keys through aliases
    const dirA = music("A"), dirB = music("B", NAMES, "archive");
    const cue = (dir, sub, ms) => ({ [path.join(dir, sub, NAMES[2] + ".mp3")]: [{ kind: "memory", ms, out: null, comment: "" }] });
    const w = await world("now", { app: ROOT, data: dataDir({ ...state310(dirA), cues: cue(dirA, "", 500) }) },
                                 { app: ROOT, data: dataDir({ ...stateEmpty(dirB, "archive"), cues: cue(dirB, "archive", 1500) }) });
    try {
      const { A, B } = w.servers;
      await enable(w);
      await ok(A, "/api/settings", { sc_enabled: false });
      await waitFor("A wrote the switch", async () => (await folderDoc(w, "A", "shared/settings"))?.data.settings.sc_enabled === false);
      await ok(B, "/api/settings", { sc_enabled: true });   // B chose the other way before it joins
      await join(w, dirB);
      await settle(w, "B has the playlists and the switch", async () =>
        (await raw(B)).settings.sc_enabled === false && (await libUids(B)).length === 2);
      assert.deepStrictEqual((await conflicts(B)).filter((c) => /sc_enabled/.test(c.key)), [], "joining asks nothing about the switch");
      assert.deepStrictEqual(await libUids(A), [LIB_1, LIB_2], "A's playlists are kept");
      await ok(B, "/api/sync/conflicts/resolve", { items: (await conflicts(B)).map((i) => ({ id: i.id, pick: "remote" })) });

      await ok(B, "/api/settings", { sc_enabled: true });
      await settle(w, "the switch back on reaches A", async () => (await raw(A)).settings.sc_enabled === true);

      // a configuration without a playlist, imported on a computer that syncs: this computer's playlists
      // stay (no confirmation is asked), and so do its per-track records
      const src = await start(ROOT, dataDir(stateEmpty(dirB, "archive")));
      const text = await exported(src);
      await stop(src);
      const trackRecords = async (s) => {
        const st = await raw(s), out = {};
        for (const m of ["assigned", "by_hand", "overrides", "edits", "na"])
          out[m] = Object.fromEntries(Object.entries(st[m] || {}).filter(([k]) => /^\d+$/.test(k)));
        return out;
      };
      const recA = await trackRecords(A), recB = await trackRecords(B);
      assert.ok(recA.assigned["1001"] && recA.by_hand["1001"] && recA.overrides["1002"] && recA.edits["1001"] && recA.na["2001"], "A has its per-track records");
      const activeB = (await raw(B)).active;
      await importConfig(B, text, [dirB]);
      assert.deepStrictEqual(await libUids(B), [LIB_1, LIB_2], "B keeps its playlists at once");
      assert.strictEqual((await raw(B)).active, activeB, "and the open one");
      assert.deepStrictEqual(await trackRecords(B), recB, "B keeps its per-track records through an import without playlists");
      assert.deepStrictEqual(await trackRecords(A), recA, "A's per-track records are not deleted by B's import");
      assert.deepStrictEqual(await libUids(A), [LIB_1, LIB_2]);
      assert.deepStrictEqual(Object.keys((await folderDoc(w, "A", "shared/collection")).data.playlists).sort(), [LIB_1, LIB_2]);

      // what B has of its own besides the playlists: a switch and a key format (shared), a cue and a mark (its own)
      await ok(B, "/api/settings", { sc_enabled: false, key_format: "openkey" });
      await settle(w, "B's settings reach A", async () => (await raw(A)).settings.key_format === "openkey");
      const KEY = "@" + U_ROOT + "/" + NAMES[0] + ".mp3";
      const aliasOf = (s) => JSON.parse(fs.readFileSync(path.join(s.data, "sync-base", "aliases.json"), "utf8"))[KEY];
      assert.strictEqual(aliasOf(B), path.join(dirB, "archive", NAMES[0] + ".mp3"), "B knows A's key for its file in archive/ by an alias");
      const pin0 = (await folderDoc(w, "A", "shared/tracks")).data.t["1001"].pin;
      const beforeA = { settings: (await raw(A)).settings, cues: (await raw(A)).cues, rec: await trackRecords(A) };
      const rawB = await raw(B);
      const there = (dir, name) => path.join(dir, "archive", name + ".mp3");

      // (a) the same file again, into a new folder with the same layout (copies of B's files): B's records
      // follow the files, and the key of each file stays the one the folder has: the pin is not read as
      // deleted and A keeps it
      const dirB2 = music("B2", NAMES, "archive");
      await importConfig(B, text, [dirB2]);
      const moved = await raw(B);
      assert.strictEqual(moved.assigned["1001"], there(dirB2, NAMES[0]), "B's pin follows its file into the new folder");
      assert.strictEqual(moved.by_hand["1001"], true);
      assert.deepStrictEqual(moved.cues, { [there(dirB2, NAMES[2])]: rawB.cues[there(dirB, NAMES[2])] }, "the cue is under the new folder");
      assert.deepStrictEqual(Object.keys(moved.no_sc), [there(dirB2, NAMES[1])].map((k) => "x:" + k), "so is the mark");
      assert.deepStrictEqual([moved.settings.key_format, moved.settings.sc_enabled], ["openkey", false], "the settings the file does not carry stay");
      assert.deepStrictEqual(await libUids(B), [LIB_1, LIB_2]);
      assert.strictEqual(aliasOf(B), there(dirB2, NAMES[0]), "the alias of the key follows the file");
      await settle(w, "B's import into the new folder is in the folder");
      assert.deepStrictEqual((await folderDoc(w, "A", "shared/tracks")).data.t["1001"].pin, pin0, "the folder still has the pin of 1001, by hand, under the same key");
      const afterA = { settings: (await raw(A)).settings, cues: (await raw(A)).cues, rec: await trackRecords(A) };
      assert.deepStrictEqual(afterA, beforeA, "A's records, cue and settings are not changed by B's import");
      assert.deepStrictEqual(await libUids(A), [LIB_1, LIB_2]);

      // (b) the same with a file that has playlists: they replace B's (confirmed), and the pin stays under its key
      const src2 = await start(ROOT, dataDir(state310(dirB2, "archive")));
      const text2 = await exported(src2);
      await stop(src2);
      const dirB3 = music("B3", NAMES, "archive");
      await importConfig(B, text2, [dirB3], { confirm_replace: true });
      const again = await raw(B);
      assert.strictEqual(again.assigned["1001"], there(dirB3, NAMES[0]));
      assert.strictEqual(aliasOf(B), there(dirB3, NAMES[0]));
      await settle(w, "B's import with playlists is in the folder", async () => (await libUids(B)).length === 2);
      assert.deepStrictEqual((await folderDoc(w, "A", "shared/tracks")).data.t["1001"].pin, pin0, "the folder still has the pin of 1001 after an import with playlists");
      assert.deepStrictEqual(await trackRecords(A), recA, "A's records survive B's import with playlists");

      // (c) into a folder laid out differently: the files sit in "new-layout/" instead of "archive/", and on A a
      // different recording sits at the path B's file now has. B's pin and the alias follow the file the import
      // matched, so the key stays the folder's and A keeps its own recording
      const decoy = path.join(dirA, "new-layout", NAMES[0] + ".mp3");
      fs.mkdirSync(path.dirname(decoy), { recursive: true });
      const made = cp.spawnSync(ffmpeg, ["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=900:d=2", "-y", decoy]);
      assert.strictEqual(made.status, 0, String(made.stderr));
      const dirB4 = music("B4", NAMES, "new-layout");
      const fresh = path.join(dirB4, "new-layout", NAMES[0] + ".mp3");
      await importConfig(B, text, [dirB4]);
      assert.strictEqual((await raw(B)).assigned["1001"], fresh, "B's pin follows the file the import matched, not its old relative path");
      assert.strictEqual(aliasOf(B), fresh, "so does the alias of the key");
      await settle(w, "B's import into the differently laid out folder is in the folder");
      assert.deepStrictEqual((await folderDoc(w, "A", "shared/tracks")).data.t["1001"].pin, pin0, "the folder keeps the pin of 1001 under its key");
      assert.strictEqual((await raw(A)).assigned["1001"], path.join(dirA, NAMES[0] + ".mp3"), "A keeps its own recording for 1001");
      await formatIs310(w);
    } finally { await w.end(); }
  });

  await step("a playlist the wizard removes stays on the other computer", async () => {
    const dirA = music("wizA"), dirB = music("wizB");
    const never = { id: "lib1", uid: LIB_1, dir: "", url: "https://soundcloud.com/example/sets/one", playlist: null };
    const w = await world("wizard", { app: ROOT, data: dataDir({ ...stateEmpty(dirA), libraries: [never], active: "lib1" }) },
                                    { app: ROOT, data: dataDir(stateEmpty(dirB)) });
    try {
      const { A, B } = w.servers;
      await enable(w);
      await join(w, dirB);
      await settle(w, "B has the playlist", async () => (await libUids(B)).length === 1);
      assert.deepStrictEqual(await libUids(B), [LIB_1]);
      // the first-run wizard on A takes out its only, never-read playlist
      const v = await ok(A, "/api/library", { op: "remove", id: "lib1", setup: true });
      assert.deepStrictEqual([v.scope, v.libraries.length], ["all", 0], "A has none right after the removal");
      await settle(w, "A has the playlist again", async () => (await libUids(A)).length === 1);
      assert.deepStrictEqual(await libUids(A), [LIB_1], "the folder's playlist comes back on A");
      assert.deepStrictEqual(await libUids(B), [LIB_1], "B never lost it");
      assert.deepStrictEqual(Object.keys((await folderDoc(w, "A", "shared/collection")).data.playlists), [LIB_1], "the folder's index still names it");
      assert.ok(!("setup_removed" in (await raw(A))), "A's removal intent is gone once the playlist is back");
    } finally { await w.end(); }
  });

  await step("a playlist the wizard removed stays in the index when another playlist is added before the next sync", async () => {
    // in process: the wizard's removal of a never-read playlist, then another playlist, then the sync of the index
    const core = require(path.join(ROOT, "dist/core.js"));
    const S = require(path.join(ROOT, "dist/syncdocs.js"));
    const never = { id: "lib1", uid: LIB_1, dir: "", url: "https://soundcloud.com/example/sets/one", playlist: null };
    const base = { collection: { roots: [{ id: "r1", uid: U_ROOT, path: path.join(T, "music-idx"), subfolders: true }] } };
    const ctx = { platform: process.platform, includePrivateLinks: false, info: () => null, aliases: new S.Aliases(process.platform) };
    const encode = (st) => S.encodeAll(st, {}, { ...ctx, roots: S.localRoots(st) }).docs.get(D.DOC.collection);
    const stFolder = core.withDefaults({ ...base, libraries: [never], active: "lib1" });
    const index = encode(stFolder);
    const folderDocs = S.encodeAll(stFolder, {}, { ...ctx, roots: S.localRoots(stFolder) }).docs;
    // the folder has the playlist's own document, so its entry in the index is one this computer could use
    const playlistData = (uid) => (folderDocs.has(D.playlistDoc(uid)) ? JSON.parse(JSON.stringify(folderDocs.get(D.playlistDoc(uid)))) : null);
    assert.deepStrictEqual(Object.keys(index.playlists), [LIB_1], "the folder's index names the never-read playlist");
    const st = core.withDefaults({ ...base, libraries: [library("lib2", "c3c3c3c3c3c3c3c3", "two", [2001])], active: "lib2", setup_removed: [LIB_1] });
    const env = { ...ctx, roots: S.localRoots(st), resolved: new Map(), isDir: () => false, playlistData };
    const r = S.reconcileDoc({ doc: D.DOC.collection, st, prefs: {}, base: JSON.parse(JSON.stringify(index)), local: encode(st),
                               remote: JSON.parse(JSON.stringify(index)), env });
    assert.deepStrictEqual(Object.keys(r.publish.playlists).sort(), [LIB_1, "c3c3c3c3c3c3c3c3"], "the index keeps the removed playlist and gets the new one");
    assert.ok(st.libraries.some((l) => l.uid === LIB_1), "the folder's playlist comes back here");
    assert.strictEqual(st.setup_removed, undefined, "and the removal intent ends with it");
    // the folder no longer names it (another computer removed it): nothing is left to keep apart
    const again = core.withDefaults({ ...base, libraries: [library("lib2", "c3c3c3c3c3c3c3c3", "two", [2001])], active: "lib2", setup_removed: [LIB_1] });
    const gone = JSON.parse(JSON.stringify(index));
    delete gone.playlists[LIB_1];
    S.reconcileDoc({ doc: D.DOC.collection, st: again, prefs: {}, base: JSON.parse(JSON.stringify(index)), local: encode(again), remote: gone,
                     env: { ...env, roots: S.localRoots(again) } });
    assert.strictEqual(again.setup_removed, undefined, "the intent ends when the folder's index no longer names the playlist");
    assert.ok(!again.libraries.some((l) => l.uid === LIB_1), "and the playlist is not brought back");
  });

  if (WITH_3X) await with3x(dir);

  console.log(`\n${passed} passed, ${failed} failed`);
}

async function with3x(dir) {
  let OLD = null;
  await step(`${OLD_TAG} builds from its tag`, async () => { OLD = build3x(); });
  if (!OLD) return;

  await step(`a database written by ${OLD_TAG} opens here on the same data, and back there after this build wrote it`, async () => {
    const data = dataDir(state310(dir));
    let s = await start(OLD, data);
    await ok(s, "/api/state");
    const before = kept(await raw(s));
    await stop(s);
    await opensTheSame(data, before);
    s = await start(ROOT, data);
    await ok(s, "/api/settings", { sc_enabled: false });
    await ok(s, "/api/library", { op: "select", id: "_all" });
    await ok(s, "/api/no-sc", { file: path.join(dir, NAMES[0] + ".mp3"), on: true });
    const after = await raw(s);
    await stop(s);
    s = await start(OLD, data);
    const v = await ok(s, "/api/state");
    assert.ok(v.tracks.length, "a playlist is open");
    const st = await raw(s);
    assert.deepStrictEqual(st.libraries.map((l) => l.uid), [LIB_1, LIB_2]);
    for (const k of ["overrides", "edits", "assigned", "no_sc", "found"]) assert.deepStrictEqual(st[k], after[k], k);
    await stop(s);
    quickCheck(data);
  });

  await step(`${OLD_TAG} opens a database of this build without a playlist`, async () => {
    const data = dataDir(stateEmpty(dir));
    let s = await start(ROOT, data);
    await ok(s, "/api/state");
    await stop(s);
    s = await start(OLD, data);
    await ok(s, "/api/state");
    assert.deepStrictEqual(byName((await raw(s)).found), byName(stateEmpty(dir).found));
  });

  await step(`sync, folder made here: ${OLD_TAG} passes sc_enabled through, a computer without a playlist keeps its playlists`, async () => {
    const dirA = music("A3"), dirB = music("B3");
    const w = await world("new-first", { app: ROOT, data: dataDir(stateEmpty(dirA)) }, { app: OLD, data: dataDir(state310(dirB)) });
    try {
      const { A, B } = w.servers;
      await ok(A, "/api/settings", { sc_enabled: false });
      await enable(w);
      await join(w, dirB);
      await settle(w, "A has the playlists of the old computer", async () => (await libUids(A)).length === 2);
      await ok(B, "/api/sync/conflicts/resolve", { items: (await conflicts(B)).map((i) => ({ id: i.id, pick: "remote" })) });
      await ok(B, "/api/settings", { cue_view: "color" });
      await settle(w, "the old computer's change arrives", async () => (await raw(A)).settings.cue_view === "color");
      assert.strictEqual((await folderDoc(w, "A", "shared/settings")).data.settings.sc_enabled, false, "the key is still in the folder");
      assert.strictEqual((await raw(A)).settings.sc_enabled, false);
      assert.deepStrictEqual(await libUids(B), [LIB_1, LIB_2]);
      await formatIs310(w);
    } finally { await w.end(); }
  });

  await step(`sync, folder made by ${OLD_TAG}: this build's switch passes through it, its playlists are kept`, async () => {
    const dirA = music("A4"), dirB = music("B4");
    const w = await world("old-first", { app: OLD, data: dataDir(state310(dirA)) }, { app: ROOT, data: dataDir(stateEmpty(dirB)) });
    try {
      const { A, B } = w.servers;
      await enable(w);
      await join(w, dirB);
      await settle(w, "this build has the playlists", async () => (await libUids(B)).length === 2);
      await ok(B, "/api/sync/conflicts/resolve", { items: (await conflicts(B)).map((i) => ({ id: i.id, pick: "remote" })) });
      await ok(B, "/api/settings", { sc_enabled: false });
      await settle(w, "the switch is in the folder", async () =>
        (await folderDoc(w, "A", "shared/settings"))?.data.settings.sc_enabled === false);
      await ok(A, "/api/settings", { cue_view: "color" });
      await settle(w, "the old computer's change arrives", async () => (await raw(B)).settings.cue_view === "color");
      assert.strictEqual((await folderDoc(w, "A", "shared/settings")).data.settings.sc_enabled, false, `${OLD_TAG} left it there`);
      assert.strictEqual((await raw(B)).settings.sc_enabled, false);
      assert.deepStrictEqual(await libUids(A), [LIB_1, LIB_2]);
      await formatIs310(w);
    } finally { await w.end(); }
  });
}

main()
  .catch((e) => { console.log("FAIL " + ((e && e.stack) || e)); failed++; })
  .finally(async () => {
    for (const s of [...SERVERS]) await stop(s);
    if (process.env.KEEP) console.log("kept: " + T);
    else fs.rmSync(T, { recursive: true, force: true });
    process.exit(failed ? 1 : 0);
  });
