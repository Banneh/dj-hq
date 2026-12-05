#!/usr/bin/env node
/* The cloud-folder sync end to end: two headless DJ HQ servers ("Studio-A" and "Laptop-B"), each
 * with its own data folder (DJHQ_DATA_DIR), port and replica of a pretend cloud drive
 * (scripts/lib/fake-cloud.js, DJHQ_CLOUD_ROOTS), driven through /api/sync/* the way the page does:
 * enable, join (plan, probe, apply), the first merge's conflicts, concurrent edits, conflicted copies
 * in three namings, shortcut sets in both formats, cut-off / iCloud-stub / never-ending reads, a
 * vanished folder, a missing manifest, a deleted document, a case-only rename, a restart with
 * conflicts queued, a quit flush, disable. Asserts: both converge, no record is lost, records of a
 * music folder one computer doesn't have survive, the conflict queue survives a restart, a
 * before-sync backup exists, the databases pass quick_check.
 *
 * Only temp folders and synthetic files (a few bytes each: nothing here plays them).
 * Run: npm run test:sync-int (builds first). KEEP=1 keeps the temp folder; DJHQ_SYNC_LOG=1 shows the
 * servers' sync notes, FAKE_CLOUD_LOG=1 the cloud's. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const cp = require("child_process");
const assert = require("assert");
const { DatabaseSync } = require("node:sqlite");
const { FakeCloud } = require("./lib/fake-cloud");

const ROOT = path.resolve(__dirname, "..");
const D = require(path.join(ROOT, "dist/syncdir.js"));
const S = require(path.join(ROOT, "dist/syncdocs.js"));
const WIN = process.platform === "win32";
const T = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-sync-int-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- the world ----------------

const cloud = new FakeCloud(path.join(T, "cloud"), ["A", "B"], { tick: 30, replica: { delay: [10, 80] } });
cloud.set("B", { manifestLast: true, manifestDelay: 3000 });
const SYNC = (n) => path.join(cloud.replica(n), "DJ HQ Sync");
const rel = (...p) => ["DJ HQ Sync", ...p].join("/");

const music = (who, folder, files) => {
  const d = path.join(T, "music-" + who, folder);
  fs.mkdirSync(d, { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(d, f), "not really audio " + f);
  return d;
};
const SHARED_FILES = ["Artist - One.mp3", "Artist - Two.mp3", "Artist - Three.mp3"];
const A_SHARED = music("A", "Shared", SHARED_FILES);
const A_ONLY = music("A", "Only-A", ["Solo - Alpha.mp3", "Solo - Beta.mp3"]);
const B_SHARED = music("B", "Shared", SHARED_FILES);
const B_OWN = music("B", "Own", ["Bee - Gamma.mp3"]);
const U1 = "aaaaaaaaaaaa0001", U2 = "aaaaaaaaaaaa0002", LIB_A = "a1a1a1a1a1a1a1a1", LIB_B = "b2b2b2b2b2b2b2b2";
const track = (id, title) => ({ id, title, user: "Artist", pub_artist: "Artist", dur: 200000, url: "https://soundcloud.com/artist/t" + id, art: "", added: 0 });
const library = (id, uid, url, title, ids) => ({ id, uid, dir: "", url, playlist: { title, url, tracks: ids.map((n) => track(n, title + " " + n)) } });

function seed(name, st) {
  const d = path.join(T, "data-" + name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "state.json"), JSON.stringify(st));
  return d;
}
const DATA_A = seed("A", {
  collection: { roots: [{ id: "r1", path: A_SHARED, uid: U1, subfolders: true }, { id: "r2", path: A_ONLY, uid: U2, subfolders: true }] },
  libraries: [library("lib1", LIB_A, "https://soundcloud.com/dj-a/sets/one", "One", [1001, 1002, 1003, 1004, 1005, 1006])], active: "lib1",
  settings: { key_format: "camelot" },
  overrides: { 1001: "have" },
  no_sc: { ["x:" + path.join(A_SHARED, "Artist - One.mp3")]: { at: 1 }, ["x:" + path.join(A_ONLY, "Solo - Alpha.mp3")]: { at: 2 } },
});
const DATA_B = seed("B", {
  collection: { roots: [{ id: "r1", path: B_SHARED, subfolders: true }, { id: "r2", path: B_OWN, subfolders: true }] },
  libraries: [library("lib1", LIB_B, "https://soundcloud.com/dj-b/sets/two", "Two", [2001, 2002, 2003])], active: "lib1",
  settings: { key_format: "musical" },
});

// ---------------- the servers ----------------

const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.unref(); s.on("error", rej);
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
});
const SRV = {};
async function start(name) {
  const prev = SRV[name];
  const port = prev ? prev.port : await freePort();
  const dataDir = name === "A" ? DATA_A : DATA_B;
  const env = {
    ...process.env,
    DJHQ_DATA_DIR: dataDir, DJHQ_PORT: String(port),
    DJHQ_CLOUD_ROOTS: JSON.stringify([{ provider: "gdrive", path: cloud.replica(name), label: "My Drive" }]),
    DJHQ_SYNC_MACHINE_NAME: name === "A" ? "Studio-A" : "Laptop-B",
    DJHQ_SYNC_DEBOUNCE_MS: "250", DJHQ_SYNC_MAX_WAIT_MS: "1500", DJHQ_SYNC_POLL_MS: "350", DJHQ_SYNC_WATCH_MS: "150",
    DJHQ_SYNC_TIMEOUT_MS: "700", DJHQ_SYNC_GRACE_MS: "5000", DJHQ_SYNC_COPY_GRACE_MS: "2500",
    DJHQ_SYNC_BACKUP_EVERY_MS: "0", DJHQ_SYNC_LIST_TTL_MS: "100",
    DJHQ_SYNC_TEST_HANG_FILE: cloud.hangFile(name),
    DJHQ_RB_DB: path.join(T, "no-rekordbox-" + name, "master.db"),   // never the real rekordbox library
  };
  const p = cp.spawn(process.execPath, [path.join(ROOT, "dist/server.js")], { env, stdio: ["ignore", "pipe", "pipe"] });
  const s = { name, port, p, log: prev ? prev.log : [], exited: false };
  const keep = (tag) => (d) => {
    for (const line of String(d).split(/\r?\n/)) if (line.trim()) {
      s.log.push(tag + line); if (s.log.length > 400) s.log.shift();
      if (process.env.DJHQ_SYNC_LOG) console.log(`  [${name}] ${line}`);
    }
  };
  p.stdout.on("data", keep(""));
  p.stderr.on("data", keep("ERR "));
  p.on("exit", () => { s.exited = true; });
  SRV[name] = s;
  for (let i = 0; i < 200; i++) {
    if (s.exited) throw new Error(`server ${name} exited at start:\n${s.log.slice(-20).join("\n")}`);
    try { const r = await fetch(`http://127.0.0.1:${port}/api/app`); if (r.ok) return s; } catch { /* not up yet */ }
    await sleep(50);
  }
  throw new Error(`server ${name} did not start`);
}
/** stop a server: SIGTERM (its handler sends what changed to the folder, closes the database);
 *  Windows has no signals: a hard stop there (a saved queue and the database survive that too) */
async function stop(name) {
  const s = SRV[name];
  if (!s || s.exited) return;
  s.p.kill("SIGTERM");
  for (let i = 0; i < 200 && !s.exited; i++) await sleep(50);
  if (!s.exited) { s.p.kill("SIGKILL"); for (let i = 0; i < 40 && !s.exited; i++) await sleep(50); }
}

async function api(name, url, body) {
  const s = SRV[name];
  const r = await fetch(`http://127.0.0.1:${s.port}${url}`, body === undefined ? {}
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { j = { text }; }
  return Object.assign(j && typeof j === "object" && !Array.isArray(j) ? j : { value: j }, { http: r.status });
}
const status = (n) => api(n, "/api/sync/status");
const raw = (n) => api(n, "/api/state/raw");
const prefs = (n) => api(n, "/api/prefs");
const conflicts = async (n) => (await api(n, "/api/sync/conflicts")).items || [];

async function waitFor(what, fn, ms = 30000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < ms) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    await sleep(120);
  }
  throw new Error(`timed out waiting for ${what} (last: ${last instanceof Error ? last.stack : JSON.stringify(last)})`);
}
/** the cloud carried everything, both servers are done (no round, nothing pending) and `extra`
 *  holds, three times in a row */
async function settle(what, extra = async () => true, ms = 40000) {
  let n = 0;
  await waitFor(what, async () => {
    let ok = cloud.idle();
    for (const name of Object.keys(SRV)) {
      if (!ok || SRV[name].exited) continue;
      const st = await status(name);
      if (st.enabled && (st.syncing || st.pending || !["synced", "conflicts"].includes(st.state))) ok = false;
    }
    ok = ok && !!(await extra());
    n = ok ? n + 1 : 0;
    return n >= 3;
  }, ms);
}
const readFolderDoc = async (who, doc) => {
  const r = await D.readDoc(SYNC(who), doc, { timeoutMs: 2000 });
  return r.state === "ok" ? r.env : null;
};
/** both servers wrote what they changed (the client is paused: nothing came in meanwhile) */
async function wrote(who, doc, test) {
  await waitFor(`${who} wrote ${doc}`, async () => {
    const st = await status(who);
    if (st.syncing || st.pending) return false;
    const env = await readFolderDoc(who, doc);
    return env && test(env.data);
  });
}

// ---------------- the test steps ----------------

let passed = 0, failed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log("ok   " + name); }
  catch (e) {
    failed++;
    console.log("FAIL " + name + "\n     " + String(e && e.stack || e).split("\n").join("\n     "));
    throw e;
  }
}
const ids = {};
const PRIM = process.platform === "darwin" ? "Meta" : "Ctrl";

async function main() {
  cloud.start();
  await start("A");
  await start("B");
  ids.A = (await status("A")).machine.id;
  ids.B = (await status("B")).machine.id;

  await step("A finds the cloud folder and sets up DJ HQ Sync in it", async () => {
    const det = await api("A", "/api/sync/detect", {});
    assert.strictEqual(det.candidates.length, 1);
    assert.strictEqual(det.candidates[0].path, cloud.replica("A"));
    assert.strictEqual(det.candidates[0].has_profile, false);
    assert.strictEqual(det.data_dir_in_cloud, false);
    const chk = await api("A", "/api/sync/check", { folder: cloud.replica("A") });
    assert.strictEqual(chk.ok, true, JSON.stringify(chk));
    assert.strictEqual(chk.profile, null);
    assert.strictEqual(chk.folder, SYNC("A"));
    const st = await api("A", "/api/sync/enable", { folder: cloud.replica("A"), scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    assert.strictEqual(st.http, 200, JSON.stringify(st));
    assert.strictEqual(st.enabled, true);
    assert.strictEqual(st.state, "synced", JSON.stringify(st));
    assert.strictEqual(st.folder, SYNC("A"));
    assert.strictEqual(st.provider, "gdrive");
    assert.deepStrictEqual(st.machine, { id: ids.A, name: "Studio-A", platform: process.platform });
    for (const f of ["djhq-sync.json", "README.txt", "shared/settings.json", "shared/collection.json", "shared/tracks.json", "shared/files.json",
                     `shared/playlists/${LIB_A}.json`, `machines/${ids.A}.json`])
      assert.ok(fs.existsSync(path.join(SYNC("A"), ...f.split("/"))), f);
    const again = await api("A", "/api/sync/enable", { folder: cloud.replica("A"), scope: {}, private_links: "declined" });
    assert.strictEqual(again.http, 409);
    assert.strictEqual(again.error, "sync_already_on");
  });

  await step("B: a folder whose manifest isn't here yet is never set up again", async () => {
    const man = path.join(SYNC("B"), "djhq-sync.json");
    await waitFor("documents on B before the manifest", () => fs.existsSync(path.join(SYNC("B"), "shared", "settings.json")) && !fs.existsSync(man), 8000);
    const chk = await api("B", "/api/sync/check", { folder: cloud.replica("B") });
    assert.strictEqual(chk.ok, false, JSON.stringify(chk));
    assert.strictEqual(chk.error, "sync_folder_not_ready");
    const en = await api("B", "/api/sync/enable", { folder: cloud.replica("B"), scope: {}, private_links: "declined" });
    assert.strictEqual(en.http, 400, JSON.stringify(en));
    assert.strictEqual(en.error, "sync_folder_not_ready");
    assert.strictEqual(en.code, "sync_folder_not_ready");
    await waitFor("the manifest on B", () => fs.existsSync(man), 10000);
    const m = await D.readManifest(SYNC("B"));
    const mA = await D.readManifest(SYNC("A"));
    assert.strictEqual(m.manifest.profile_id, mA.manifest.profile_id, "B's manifest is A's");
    const ok = await api("B", "/api/sync/check", { folder: SYNC("B") });
    assert.strictEqual(ok.ok, true, JSON.stringify(ok));
    assert.strictEqual(ok.profile.readable, true);
    assert.strictEqual(ok.profile.writable, true);
    assert.deepStrictEqual(ok.profile.machines.map((x) => x.name), ["Studio-A"]);
    const has = await api("B", "/api/sync/enable", { folder: cloud.replica("B"), scope: {}, private_links: "declined" });
    assert.strictEqual(has.http, 409);
    assert.strictEqual(has.error, "sync_has_profile");
  });

  await step("B joins: plan, probe, apply; the first merge asks about what differs", async () => {
    const plan = await api("B", "/api/sync/join/plan", { folder: cloud.replica("B") });
    assert.strictEqual(plan.http, 200, JSON.stringify(plan));
    const r1 = plan.roots.find((r) => r.uid === U1), r2 = plan.roots.find((r) => r.uid === U2);
    assert.strictEqual(r1.label, "Shared");
    assert.strictEqual(r1.proposed_path, B_SHARED, "a folder of the same name is proposed");
    assert.strictEqual(r1.match_count, 1);
    assert.deepStrictEqual(r1.others, [{ machine_name: "Studio-A", path: A_SHARED }]);
    assert.strictEqual(r2.label, "Only-A");
    assert.strictEqual(r2.proposed_path, null);
    assert.ok(plan.conflicts_preview >= 1, "key_format differs");
    assert.deepStrictEqual(plan.files_ambiguous, []);
    assert.strictEqual((await api("B", "/api/sync/join/probe", { uid: U1, path: B_SHARED })).match_count, 1);
    assert.strictEqual((await api("B", "/api/sync/join/probe", { uid: U1, path: B_OWN })).match_count, 0);
    const st = await api("B", "/api/sync/join/apply", { folder: cloud.replica("B"), roots: { [U1]: B_SHARED, [U2]: null }, files: {},
                                                        scope: { settings: true, playlists: true, files: true }, private_links: "declined", bulk: "ask" });
    assert.strictEqual(st.http, 200, JSON.stringify(st));
    assert.strictEqual(st.enabled, true);
    assert.strictEqual(st.state, "conflicts", JSON.stringify(st));
    const items = await conflicts("B");
    const kf = items.find((i) => i.doc === "shared/settings" && /key_format/.test(i.key));
    assert.ok(kf, JSON.stringify(items));
    assert.strictEqual(kf.kind, "setting");
    assert.strictEqual(kf.local.value, "musical");
    assert.strictEqual(kf.remote.value, "camelot");
    assert.strictEqual(kf.remote.machine_name, "Studio-A");
    // B writes the settings document twice while the difference waits (other settings changed): the
    // second time the folder's version is B's own, yet the other side is still Studio-A's value
    for (const view of ["classic", "color"]) {
      assert.strictEqual((await api("B", "/api/settings", { cue_view: view })).http, 200);
      await waitFor("B wrote its settings", async () => {
        const env = await readFolderDoc("B", "shared/settings"), s = await status("B");
        return env && env.data.settings && env.data.settings.cue_view === view && !s.syncing && !s.pending;
      });
    }
    const again = (await conflicts("B")).find((i) => i.id === kf.id);
    assert.ok(again, "the difference still waits");
    assert.strictEqual(again.remote.machine_name, "Studio-A", "the value's writer, not the document's");
    assert.strictEqual(again.remote.at, kf.remote.at);
    const rb = await raw("B");
    assert.strictEqual(rb.collection.roots.find((r) => r.path === B_SHARED).uid, U1, "B's Shared folder is the shared one now");
    assert.deepStrictEqual(rb.libraries.map((l) => l.uid).sort(), [LIB_A, LIB_B]);
    assert.strictEqual(rb.libraries.find((l) => l.uid === LIB_A).playlist.tracks.length, 6);
    // only the conflicts left: resolve them all with A's values
    const left = await api("B", "/api/sync/conflicts/resolve", { items: items.map((i) => ({ id: i.id, pick: "remote" })) });
    assert.strictEqual(left.left, 0);
    await settle("B took A's settings", async () => (await raw("B")).settings.key_format === "camelot"
      && (await raw("A")).libraries.some((l) => l.uid === LIB_B) && (await conflicts("B")).length === 0);
    const ra = await raw("A");
    assert.strictEqual(ra.settings.key_format, "camelot");
    assert.strictEqual(ra.libraries.find((l) => l.uid === LIB_B).playlist.tracks.length, 3);
  });

  ids.OWN = (await raw("B")).collection.roots.find((r) => r.path === B_OWN).uid;

  await step("edits on both computers at once: no record is lost", async () => {
    await Promise.all([
      api("A", "/api/override", { id: 1002, status: "missing" }),
      api("A", "/api/override", { id: 1003, status: "have" }),
      api("A", "/api/no-sc", { file: path.join(A_SHARED, "Artist - Two.mp3") }),
      api("B", "/api/override", { id: 1004, status: "have" }),
      api("B", "/api/override", { id: 2001, status: "missing" }),
      api("B", "/api/no-sc", { file: path.join(B_SHARED, "Artist - Three.mp3") }),
      api("B", "/api/no-sc", { file: path.join(B_OWN, "Bee - Gamma.mp3") }),
    ]);
    const want = { 1001: "have", 1002: "missing", 1003: "have", 1004: "have", 2001: "missing" };
    const sameOverrides = async (n) => JSON.stringify((await raw(n)).overrides) === JSON.stringify(want);
    await settle("the union on both", async () => await sameOverrides("A") && await sameOverrides("B"));
    const ra = await raw("A"), rb = await raw("B");
    const noSc = (st, dir) => Object.keys(st.no_sc || {}).filter((k) => k.startsWith("x:" + dir + path.sep)).map((k) => path.basename(k)).sort();
    assert.deepStrictEqual(noSc(ra, A_SHARED), ["Artist - One.mp3", "Artist - Three.mp3", "Artist - Two.mp3"]);
    assert.deepStrictEqual(noSc(rb, B_SHARED), ["Artist - One.mp3", "Artist - Three.mp3", "Artist - Two.mp3"]);
    assert.deepStrictEqual(noSc(ra, A_ONLY), ["Solo - Alpha.mp3"], "A's own folder's mark stays");
    assert.deepStrictEqual(noSc(rb, B_OWN), ["Bee - Gamma.mp3"]);
    // the marks in folders the other computer doesn't have are carried in the document
    const files = await readFolderDoc("A", "shared/files");
    assert.ok(files.data.f[`@${U2}/Solo - Alpha.mp3`], "A's Only-A mark in the folder");
    assert.ok(files.data.f[`@${ids.OWN}/Bee - Gamma.mp3`], "B's Own mark in the folder");
    const sb = await status("B"), sa = await status("A");
    const dB = sb.dormant.roots.find((r) => r.uid === U2), dA = sa.dormant.roots.find((r) => r.uid === ids.OWN);
    assert.ok(dB && dB.label === "Only-A" && dB.hint.machine === "Studio-A" && dB.hint.path === A_ONLY, JSON.stringify(sb.dormant));
    assert.ok(dA && dA.label === "Own" && dA.hint.machine === "Laptop-B" && dA.hint.path === B_OWN, JSON.stringify(sa.dormant));
    assert.deepStrictEqual(sb.machines.map((m) => [m.name, m.self]).sort(), [["Laptop-B", true], ["Studio-A", false]]);
  });

  /** both computers change one record while the cloud client is stopped; then it carries A's
   *  first, so B's version becomes a conflicted copy named the client's way */
  async function collide(copyStyle, doc, changeA, changeB, testA, testB) {
    cloud.set("B", { copyStyle });
    await settle("quiet before " + doc);
    cloud.pause("A"); cloud.pause("B");
    await Promise.all([changeA(), changeB()]);
    await wrote("A", doc, testA);
    await wrote("B", doc, testB);
    const mark = cloud.log.length;
    cloud.pause("A", false); cloud.pause("B", false);
    const line = await waitFor("a conflicted copy of " + doc, () => cloud.log.slice(mark).find((l) => l.includes("conflict on " + rel(doc + ".json"))), 10000);
    return line.slice(line.indexOf(" -> ") + 4);
  }
  /** answer every conflict on B (else A) with `pick`, until none is left anywhere */
  async function resolveAll(pick) {
    await waitFor("every conflict answered", async () => {
      for (const n of ["B", "A"]) {
        const items = await conflicts(n);
        if (items.length) { await api(n, "/api/sync/conflicts/resolve", { items: items.map((i) => ({ id: i.id, pick })) }); return false; }
      }
      const sa = await status("A"), sb = await status("B");
      return sa.conflicts === 0 && sb.conflicts === 0 && !sa.syncing && !sb.syncing && cloud.idle();
    }, 40000);
  }

  await step("the same record on both: a conflicted copy \"(1)\", asked, answered, the same everywhere", async () => {
    const tracksHas = (v) => (d) => d.t && d.t["1005"] && d.t["1005"].override === v;
    const copy = await collide("(1)", "shared/tracks",
      () => api("A", "/api/override", { id: 1005, status: "have" }), () => api("B", "/api/override", { id: 1005, status: "missing" }),
      tracksHas("have"), tracksHas("missing"));
    assert.strictEqual(copy, rel("shared", "tracks (1).json"));
    await waitFor("the conflict is asked", async () => (await conflicts("B")).length + (await conflicts("A")).length > 0, 20000);
    const items = [...await conflicts("B"), ...await conflicts("A")];
    const it = items.find((i) => i.doc === "shared/tracks");
    assert.ok(it, JSON.stringify(items));
    assert.strictEqual(it.kind, "track_override");
    assert.ok(["have", "missing"].includes(it.local.value) && ["have", "missing"].includes(it.remote.value) && it.local.value !== it.remote.value);
    await resolveAll("local");
    await settle("1005 the same on both", async () => (await raw("A")).overrides[1005] === (await raw("B")).overrides[1005] && cloud.copies().length === 0);
    assert.ok(["have", "missing"].includes((await raw("A")).overrides[1005]));
    assert.strictEqual((await raw("A")).overrides[1004], "have", "nothing else lost");
  });

  await step("a setting on both: \"conflicted copy\" naming", async () => {
    const wave = (v) => (d) => d.settings && d.settings.wave_style === v;
    const copy = await collide("conflicted copy", "shared/settings",
      () => api("A", "/api/settings", { wave_style: "blue" }), () => api("B", "/api/settings", { wave_style: "3band" }), wave("blue"), wave("3band"));
    assert.strictEqual(copy, rel("shared", "settings (B's conflicted copy 2026-12-05).json"));
    await waitFor("the conflict is asked", async () => (await conflicts("B")).length + (await conflicts("A")).length > 0, 20000);
    await resolveAll("remote");
    await settle("wave_style the same", async () => (await raw("A")).settings.wave_style === (await raw("B")).settings.wave_style && cloud.copies().length === 0);
  });

  await step("a preference on both: \"name 2\" naming", async () => {
    const theme = (v) => (d) => d.prefs && d.prefs.theme === v;
    const copy = await collide("name 2", "shared/settings",
      () => api("A", "/api/prefs", { theme: "dark" }), () => api("B", "/api/prefs", { theme: "light" }), theme("dark"), theme("light"));
    assert.strictEqual(copy, rel("shared", "settings 2.json"));
    await waitFor("the conflict is asked", async () => (await conflicts("B")).length + (await conflicts("A")).length > 0, 20000);
    await resolveAll("local");
    await settle("theme the same", async () => (await prefs("A")).theme === (await prefs("B")).theme && cloud.copies().length === 0);
    // merged copies are kept on this computer, out of the folder
    const kept = ["A", "B"].flatMap((n) => { try { return fs.readdirSync(path.join(n === "A" ? DATA_A : DATA_B, "sync-conflicts")); } catch { return []; } })
      .filter((f) => f !== "queue.json");
    assert.ok(kept.length >= 1, "a merged copy in sync-conflicts/");
  });

  await step("shortcuts: format 2 (\"Mod\") in the folder and on every computer, a set without \"$v\" read with its writer's platform", async () => {
    // a set saved before formats (no "$v": this computer's physical modifiers) goes out as format 2
    await api("A", "/api/prefs", { keys: { "cue.loop": PRIM + "+KeyL" } });
    await settle("B has A's shortcut", async () => ((await prefs("B")).keys || {})["cue.loop"] === "Mod+KeyL");
    const env = await readFolderDoc("A", "shared/settings");
    assert.deepStrictEqual(env.data.prefs.keys, { $v: 2, "cue.loop": "Mod+KeyL" });
    assert.strictEqual((await prefs("B")).keys.$v, 2, "B keeps format 2");
    // a computer of an older DJ HQ on ANOTHER system than this one writes its physical modifiers
    // (no "$v"): read with ITS platform. Read with this computer's, its primary modifier would
    // stay a plain Ctrl or Meta.
    const other = process.platform === "darwin" ? { platform: "win32", prim: "Ctrl" } : { platform: "darwin", prim: "Meta" };
    const C = "c0c0c0c0-0000-4000-8000-00000000000c", DD = "d0d0d0d0-0000-4000-8000-00000000000d";
    const machine = (id, name, platform) => {
      const e = D.makeEnvelope("machines/" + id, { name, platform, app_version: "3.0.0", last_seen: new Date().toISOString(), roots: {}, capabilities: {} }, { rev: 1, writer: id });
      cloud.put(rel("machines", id + ".json"), D.envelopeText(e));
    };
    const settingsBy = async (writer, keys, extra = {}) => {
      const cur = await readFolderDoc("A", "shared/settings");
      const data = JSON.parse(JSON.stringify(cur.data));
      data.prefs = { ...(data.prefs || {}), ...extra, keys };
      const e = D.makeEnvelope("shared/settings", data, { rev: cur.rev + 1, writer, parents: D.parentsOf(cur) });
      cloud.put(rel("shared", "settings.json"), D.envelopeText(e));
    };
    const loopOn = async (n) => ((await prefs(n)).keys || {})["cue.loop"];
    machine(C, "Old-C", other.platform);
    await settle("C's machine document", async () => (await status("A")).machines.some((m) => m.name === "Old-C") && (await status("B")).machines.some((m) => m.name === "Old-C"));
    await settingsBy(C, { "cue.loop": other.prim + "+KeyK" });
    await settle("C's set on both, as format 2", async () => await loopOn("A") === "Mod+KeyK" && await loopOn("B") === "Mod+KeyK");
    // a format-2 set from C: "Mod" as it is
    await settingsBy(C, { $v: 2, "cue.loop": "Mod+Shift+KeyJ" });
    await settle("C's format-2 set on both", async () => await loopOn("A") === "Mod+Shift+KeyJ" && await loopOn("B") === "Mod+Shift+KeyJ");
    // a set without "$v" from a computer nobody knows the platform of: waits, never guessed
    await settingsBy(DD, { "cue.loop": other.prim + "+KeyM" });
    await waitFor("both read D's version", async () => (await status("A")).waiting.some((w) => w === "shared/settings:writer")
      && (await status("B")).waiting.some((w) => w === "shared/settings:writer"), 15000);
    await sleep(1200);
    assert.strictEqual(await loopOn("A"), "Mod+Shift+KeyJ", "not read with A's platform");
    assert.strictEqual(await loopOn("B"), "Mod+Shift+KeyJ");
    machine(DD, "Old-D", other.platform);
    await settle("D's set with D's platform", async () => await loopOn("A") === "Mod+KeyM" && await loopOn("B") === "Mod+KeyM");
    // a newer DJ HQ's set ("$v": 3): passes through untouched, the rest of the document still comes in
    const theme = (await prefs("A")).theme === "dark" ? "light" : "dark";
    await settingsBy(C, { $v: 3, "cue.loop": "Hyper+KeyL" }, { theme });
    await settle("the theme comes in, the newer set doesn't", async () => (await prefs("A")).theme === theme && (await prefs("B")).theme === theme);
    assert.strictEqual(await loopOn("A"), "Mod+KeyM");
    assert.strictEqual(await loopOn("B"), "Mod+KeyM");
    assert.ok(!(await status("A")).waiting.some((w) => w.startsWith("shared/settings")), "nothing waits for a newer set");
    await sleep(1500);
    assert.deepStrictEqual((await readFolderDoc("A", "shared/settings")).data.prefs.keys, { $v: 3, "cue.loop": "Hyper+KeyL" }, "never overwritten");
    // and back to format 2 for the steps after this one
    await settingsBy(C, { $v: 2, "cue.loop": "Mod+KeyL" });
    await settle("format 2 again", async () => await loopOn("A") === "Mod+KeyL" && await loopOn("B") === "Mod+KeyL");
  });

  await step("cut-off files, iCloud stubs and reads that never end: \"not here yet\", never deleted", async () => {
    const before = Object.keys((await raw("B")).overrides).length;
    const seen = new Set();
    let watching = true;
    const watch = (async () => { while (watching) { try { seen.add((await status("B")).state); } catch { /* restarting */ } await sleep(60); } })();
    for (const [mode, v] of [["truncate", "us"], ["stub", "hybrid"], ["hang", "both"]]) {
      cloud.set("B", { mode });
      await api("A", "/api/settings", { key_names: v });
      const o = mode === "stub" ? "have" : "missing";
      await api("A", "/api/override", { id: 1006, status: o });
      await settle(`B gets key_names ${v} (${mode})`, async () => { const r = await raw("B"); return r.settings.key_names === v && r.overrides[1006] === o; }, 60000);
      assert.strictEqual(Object.keys((await raw("B")).overrides).length, before + 1, "B lost no records (" + mode + ")");
      assert.ok(!seen.has("error"), "never an error: " + [...seen]);
    }
    watching = false;
    await watch;
    cloud.set("B", { mode: "normal" });
  });

  await step("the folder vanishes on B: waits, never makes it again, carries on when it is back", async () => {
    cloud.vanish("B");
    await waitFor("B waits for its drive", async () => (await status("B")).state === "waiting_drive", 15000);
    await api("B", "/api/override", { id: 2002, status: "have" });
    await api("A", "/api/override", { id: 2003, status: "missing" });
    await sleep(1500);
    assert.ok(!fs.existsSync(SYNC("B")), "B never made the folder again");
    assert.strictEqual((await status("B")).state, "waiting_drive");
    cloud.restore("B");
    await settle("both have both changes", async () => {
      const a = await raw("A"), b = await raw("B");
      return a.overrides[2002] === "have" && b.overrides[2003] === "missing";
    });
  });

  await step("the manifest goes missing: an error, never set up again; back when it is back", async () => {
    const man = path.join(SYNC("A"), "djhq-sync.json");
    const text = fs.readFileSync(man, "utf8");
    fs.unlinkSync(man);
    await waitFor("both stop", async () => (await status("A")).error === "sync_manifest_missing" && (await status("B")).error === "sync_manifest_missing", 15000);
    await api("A", "/api/override", { id: 1002, status: "have" });
    await sleep(1500);
    assert.ok(!fs.existsSync(man) && !fs.existsSync(path.join(SYNC("B"), "djhq-sync.json")), "no manifest made again");
    assert.strictEqual((await status("A")).state, "error");
    cloud.put(rel("djhq-sync.json"), text);
    await settle("on again", async () => (await raw("B")).overrides[1002] === "have");
  });

  await step("a document deleted from the folder: its records stay, it is written again", async () => {
    const before = JSON.stringify((await raw("B")).overrides);
    fs.unlinkSync(path.join(SYNC("A"), "shared", "tracks.json"));
    await waitFor("both see it missing", async () => (await status("A")).waiting.some((w) => w.startsWith("shared/tracks:"))
      || !fs.existsSync(path.join(SYNC("B"), "shared", "tracks.json")), 10000);
    await settle("tracks.json written again", async () => !!(await readFolderDoc("A", "shared/tracks")) && !!(await readFolderDoc("B", "shared/tracks")), 60000);
    assert.strictEqual(JSON.stringify((await raw("B")).overrides), before);
    assert.strictEqual(JSON.stringify((await raw("A")).overrides), before);
    const env = await readFolderDoc("A", "shared/tracks");
    assert.strictEqual(env.data.t["2001"].override, "missing");
  });

  await step("a case-only rename of a document: its name is put back, nothing lost", async () => {
    cloud.caseRename("A", rel("shared", "collection.json"), rel("shared", "Collection.json"));
    await settle("collection.json again", async () => ["A", "B"].every((n) => {
      const names = fs.readdirSync(path.join(SYNC(n), "shared"));
      return names.includes("collection.json") && !names.includes("Collection.json");
    }));
    for (const n of ["A", "B"]) assert.deepStrictEqual((await raw(n)).libraries.map((l) => l.uid).sort(), [LIB_A, LIB_B], n + " keeps both playlists");
    assert.ok(!cloud.server.has(rel("shared", "Collection.json")) || cloud.server.get(rel("shared", "Collection.json")).deleted);
  });

  await step("conflicts survive a restart", async () => {
    await collide("(1)", "shared/settings",
      () => api("A", "/api/settings", { key_names: "pl" }), () => api("B", "/api/settings", { key_names: "us" }),
      (d) => d.settings.key_names === "pl", (d) => d.settings.key_names === "us");
    const who = await waitFor("a queued conflict", async () => {
      for (const n of ["B", "A"]) if ((await conflicts(n)).length) return n;
      return null;
    }, 20000);
    const before = (await conflicts(who)).map((i) => i.id).sort();
    await stop(who);
    await start(who);
    const after = (await conflicts(who)).map((i) => i.id).sort();
    assert.deepStrictEqual(after, before, "the same conflicts after the restart");
    await resolveAll("local");
    await settle("key_names the same", async () => (await raw("A")).settings.key_names === (await raw("B")).settings.key_names);
  });

  if (!WIN) await step("quit: what changed goes to the folder before the app closes", async () => {
    await api("B", "/api/override", { id: 2003, status: "have" });
    await stop("B");
    await waitFor("A has B's last change", async () => (await raw("A")).overrides[2003] === "have", 20000);
    await start("B");
  });

  await step("before-sync backups exist; the conflict copies are kept here", async () => {
    for (const d of [DATA_A, DATA_B]) {
      const b = fs.readdirSync(path.join(d, "backups")).filter((f) => /-before-sync\.djhq\.db$/.test(f));
      assert.ok(b.length >= 1 && b.length <= 5, d + ": " + b);
    }
  });

  await step("B switches sync off (and takes its machine document out): its data stays", async () => {
    const keep = JSON.stringify((await raw("B")).overrides);
    const st = await api("B", "/api/sync/disable", { remove: "machine" });
    assert.strictEqual(st.enabled, false);
    assert.strictEqual(st.state, "off");
    assert.ok(!fs.existsSync(path.join(SYNC("B"), "machines", ids.B + ".json")));
    assert.strictEqual(JSON.stringify((await raw("B")).overrides), keep);
    await waitFor("A sees B gone", async () => !(await status("A")).machines.some((m) => m.name === "Laptop-B"), 20000);
    assert.ok(fs.existsSync(path.join(SYNC("A"), "djhq-sync.json")), "the folder stays for the others");
  });

  await stop("A");
  await stop("B");
  await cloud.stop();

  await step("the databases (and a backup) pass quick_check", async () => {
    const dbs = [path.join(DATA_A, "djhq.db"), path.join(DATA_B, "djhq.db")];
    const bk = fs.readdirSync(path.join(DATA_B, "backups")).filter((f) => /-before-sync\.djhq\.db$/.test(f)).sort().pop();
    dbs.push(path.join(DATA_B, "backups", bk));
    for (const p of dbs) {
      const db = new DatabaseSync(p, { readOnly: true });
      try { assert.deepStrictEqual(db.prepare("PRAGMA quick_check").all().map((r) => Object.values(r)[0]), ["ok"], p); }
      finally { db.close(); }
    }
  });
}

main().then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  if (!process.env.KEEP) { try { fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { console.log("(temp folder left: " + T + ")"); } }
  else console.log("kept: " + T);
  process.exit(failed ? 1 : 0);
}, async (e) => {
  if (!failed) console.log("FAIL " + (e && e.stack || e));
  for (const n of Object.keys(SRV)) console.log(`\n--- ${n} (last lines) ---\n` + SRV[n].log.slice(-40).join("\n"));
  console.log("\n--- cloud (last lines) ---\n" + cloud.log.slice(-30).join("\n"));
  for (const n of Object.keys(SRV)) { try { await stop(n); } catch { /* gone */ } }
  try { await cloud.stop(); } catch { /* stopped */ }
  console.log(`\n${passed} passed, ${failed || 1} failed\nkept: ${T}`);
  process.exit(1);
});
