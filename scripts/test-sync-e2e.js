#!/usr/bin/env node
/* Cloud sync end to end with the music in the cloud drive: two headless DJ HQ servers ("Studio-A"
 * and "Laptop-B"), each with its own data folder (DJHQ_DATA_DIR), port and replica of a pretend
 * Google Drive (scripts/lib/fake-cloud.js, DJHQ_CLOUD_ROOTS) that holds the sync folder AND a music
 * folder, driven through the HTTP API the way the page does:
 *   - A switches sync on; B joins: the music folder in the drive is proposed by its place in the
 *     drive ({provider, rel}); a folder kept outside it, laid out another way on B, is proposed by
 *     its name and its files found by name and their size / length (hints); a file of the same
 *     name that is another recording is asked about, never taken;
 *   - pins, cues and marks reach B on B's own files;
 *   - a file only in the cloud on B (a sparse file: no blocks on disk) is listed, never read;
 *   - edits on both at once; the same file's cues on both: asked, answered, the same everywhere;
 *   - leases: while A works in the shared folder, B's file operations there get 423 sync_locked
 *     naming A, and go through once A is done;
 *   - A renames a file: B's pin and cues follow it (moves.json) once the drive brought it;
 *   - both change one music file at once: the drive's conflict copy is listed on both, resolved
 *     once, the same everywhere; nothing is lost.
 *
 * Only temp folders, synthetic WAVs (made here, no ffmpeg needed) and a rekordbox path that
 * doesn't exist. Run: npm run test:sync-e2e (builds first). KEEP=1 keeps the temp folder;
 * DJHQ_SYNC_LOG=1 shows the servers' sync notes, FAKE_CLOUD_LOG=1 the drive's. */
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
const L = require(path.join(ROOT, "dist/synclock.js"));
const WIN = process.platform === "win32";
const T = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-sync-e2e-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- the world ----------------

const cloud = new FakeCloud(path.join(T, "cloud"), ["A", "B"], { tick: 30, replica: { delay: [10, 60] } });
const SYNC = (n) => path.join(cloud.replica(n), "DJ HQ Sync");
const TECHNO = (n, ...f) => path.join(cloud.replica(n), "Music", "Techno", ...f);
const TECH_REL = (f) => "Music/Techno/" + f;
// a folder outside the drive on both computers, its files laid out another way on B
const CRATE_A = path.join(T, "music-A", "Crate"), CRATE_B = path.join(T, "music-B", "Crate");

/** a short mono WAV (a sine), written as one file */
function wav(p, secs, freq) {
  const sr = 22050, n = Math.round(secs * sr), data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * freq * i / sr) * 9000), i * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii"); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii"); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii"); h.writeUInt32LE(data.length, 40);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.concat([h, data]));
  return p;
}
const bytes = (p) => fs.readFileSync(p);
const same = (a, b) => { try { return bytes(a).equals(bytes(b)); } catch { return false; } };

// the drive's music, made on A (the drive brings it to B)
const DEEP = wav(TECHNO("A", "deep dive master.wav"), 2, 440);
const KICK = wav(TECHNO("A", "Kick Loop.wav"), 1, 220);
wav(TECHNO("A", "Cloud Only.wav"), 3, 330);
wav(TECHNO("A", "Junk.wav"), 0.5, 550);
// the crate: A's layout, and B's copy of the same music another way (plus another "Intro.wav")
wav(path.join(CRATE_A, "2026", "Deep Space.wav"), 1.5, 660);
wav(path.join(CRATE_A, "Live", "Same.wav"), 2, 300);
wav(path.join(CRATE_A, "Intro.wav"), 1, 600);
fs.mkdirSync(path.join(CRATE_B, "a"), { recursive: true });
fs.copyFileSync(path.join(CRATE_A, "2026", "Deep Space.wav"), path.join(CRATE_B, "Deep Space.wav"));
wav(path.join(CRATE_B, "a", "Same.wav"), 1, 310);   // the same name, another recording
fs.mkdirSync(path.join(CRATE_B, "b"), { recursive: true });
fs.copyFileSync(path.join(CRATE_A, "Live", "Same.wav"), path.join(CRATE_B, "b", "Same.wav"));
wav(path.join(CRATE_B, "x", "Intro.wav"), 3, 610);   // the same name, another length: not A's Intro

const U_T = "eeeeeeeeeeee0001", U_C = "eeeeeeeeeeee0002", LIB_A = "a1a1a1a1a1a1a1a1", LIB_B = "b2b2b2b2b2b2b2b2";
const track = (id, title) => ({ id, title, user: "Artist", pub_artist: "Artist", dur: 2000, url: "https://soundcloud.com/artist/t" + id, art: "", added: 0 });
const library = (id, uid, url, title, list) => ({ id, uid, dir: "", url, playlist: { title, url, tracks: list.map(([n, t]) => track(n, t)) } });
function seed(name, st) {
  const d = path.join(T, "data-" + name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "state.json"), JSON.stringify(st));
  return d;
}
const DATA_A = seed("A", {
  collection: { roots: [{ id: "r1", path: TECHNO("A"), uid: U_T, subfolders: true }, { id: "r2", path: CRATE_A, uid: U_C, subfolders: true }] },
  libraries: [library("lib1", LIB_A, "https://soundcloud.com/dj-a/sets/promo", "Promo", [[1001, "Deep Dive"], [1002, "Kick Loop"], [1003, "Night Run"]])],
  active: "lib1", settings: { key_format: "camelot" },
});
const DATA_B = seed("B", {
  collection: { roots: [{ id: "r1", path: CRATE_B, subfolders: true }] },
  libraries: [library("lib1", LIB_B, "https://soundcloud.com/dj-b/sets/mine", "Mine", [[2001, "Warm Up"]])],
  active: "lib1", settings: { key_format: "camelot" },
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
  const env = {
    ...process.env,
    DJHQ_DATA_DIR: name === "A" ? DATA_A : DATA_B, DJHQ_PORT: String(port),
    DJHQ_CLOUD_ROOTS: JSON.stringify([{ provider: "gdrive", path: cloud.replica(name), label: "My Drive" }]),
    DJHQ_SYNC_MACHINE_NAME: name === "A" ? "Studio-A" : "Laptop-B",
    DJHQ_SYNC_DEBOUNCE_MS: "250", DJHQ_SYNC_MAX_WAIT_MS: "1500", DJHQ_SYNC_POLL_MS: "350", DJHQ_SYNC_WATCH_MS: "150",
    DJHQ_SYNC_TIMEOUT_MS: "1500", DJHQ_SYNC_GRACE_MS: "5000", DJHQ_SYNC_COPY_GRACE_MS: "2500",
    DJHQ_SYNC_BACKUP_EVERY_MS: "0", DJHQ_SYNC_LIST_TTL_MS: "100",
    // leases in seconds, not minutes: a claim settles in 0.3 s and is kept 4 s after an operation
    DJHQ_SYNC_LEASE_TIMING: JSON.stringify({ settleMs: 300, ttlMs: 30000, renewMs: 5000, recheckMs: 600, lingerMs: 4000, pollMs: 150, ioTimeoutMs: 3000 }),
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
/** SIGTERM (the server sends what changed and closes its database); a hard stop on Windows */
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
/** the leases' claims in a computer's copy of the sync folder */
const claimsIn = (who) => { try { return fs.readdirSync(path.join(SYNC(who), "locks")).filter((f) => f.endsWith(".json")); } catch { return []; } };
/** quiet, three times in a row: the drive has carried everything, both computers are done (no
 *  round, nothing pending; synced, or waiting for an answer), nobody holds a lease (one lingers a
 *  few seconds after an operation, for the next one) and `extra` holds */
async function settle(what, extra = async () => true, ms = 45000) {
  let n = 0;
  await waitFor(what, async () => {
    let ok = cloud.idle() && Object.keys(SRV).every((name) => !claimsIn(name).length);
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
const cuesOf = (st, p) => (st.cues || {})[p] || null;
const plain = (list) => (list || []).map((c) => [c.kind, c.slot ?? null, c.ms, c.comment || ""]);

// ---------------- the steps ----------------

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
const CUES_A = [{ kind: "memory", ms: 500, comment: "intro" }, { kind: "hot", slot: 0, ms: 1000 }];

async function main() {
  cloud.start();
  await start("A");
  await start("B");
  ids.A = (await status("A")).machine.id;
  ids.B = (await status("B")).machine.id;

  await step("A marks its files and switches sync on: the music folder in the drive is known by its place in it", async () => {
    let r = await api("A", "/api/collection/view", {});
    assert.strictEqual(r.http, 200, JSON.stringify(r).slice(0, 300));
    for (const f of [path.join(CRATE_A, "Live", "Same.wav"), path.join(CRATE_A, "2026", "Deep Space.wav"), path.join(CRATE_A, "Intro.wav")]) {
      r = await api("A", "/api/no-sc", { file: f });
      assert.strictEqual(r.http, 200, JSON.stringify(r).slice(0, 300));
    }
    r = await api("A", "/api/assign", { id: 1001, file: DEEP });
    assert.strictEqual(r.http, 200, JSON.stringify(r).slice(0, 300));
    r = await api("A", "/api/track/cues", { path: DEEP, cues: CUES_A });
    assert.strictEqual(r.http, 200, JSON.stringify(r).slice(0, 300));
    const st = await api("A", "/api/sync/enable", { folder: cloud.replica("A"), scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    assert.strictEqual(st.http, 200, JSON.stringify(st));
    assert.deepStrictEqual([st.enabled, st.state, st.folder, st.provider], [true, "synced", SYNC("A"), "gdrive"], JSON.stringify(st));
    const m = await readFolderDoc("A", "machines/" + ids.A);
    assert.deepStrictEqual([m.data.roots[U_T].path, m.data.roots[U_T].cloud], [TECHNO("A"), { provider: "gdrive", rel: "Music/Techno" }]);
    assert.strictEqual(m.data.roots[U_C].path, CRATE_A);
    assert.ok(!m.data.roots[U_C].cloud, "a folder outside the drive has no place in it");
    const files = (await readFolderDoc("A", "shared/files")).data.f;
    const h = files[`@${U_C}/Live/Same.wav`].hint;
    assert.strictEqual(h.size, fs.statSync(path.join(CRATE_A, "Live", "Same.wav")).size, JSON.stringify(h));
    assert.deepStrictEqual(plain(files[`@${U_T}/deep dive master.wav`].cues), plain(CUES_A));
    const t = (await readFolderDoc("A", "shared/tracks")).data.t;
    assert.deepStrictEqual(t["1001"].pin, { file: `@${U_T}/deep dive master.wav`, by_hand: true });
  });

  await step("B: the drive brings the music and the sync folder; one file is only in the cloud here", async () => {
    await waitFor("the music and the manifest on B", () => ["deep dive master.wav", "Kick Loop.wav", "Cloud Only.wav", "Junk.wav"].every((f) => same(TECHNO("B", f), TECHNO("A", f)))
      && fs.existsSync(path.join(SYNC("B"), "djhq-sync.json")), 20000);
    if (!WIN) {   // Windows' stat has no block count: nothing there can tell a file only in the cloud
      cloud.evict("B", TECH_REL("Cloud Only.wav"));
      const st = fs.statSync(TECHNO("B", "Cloud Only.wav"));
      assert.deepStrictEqual([st.size, st.blocks], [fs.statSync(TECHNO("A", "Cloud Only.wav")).size, 0]);
    }
    const r = await api("B", "/api/collection/view", {});   // B's own crate scanned (its files' size and length known)
    assert.strictEqual(r.http, 200, JSON.stringify(r).slice(0, 300));
  });

  await step("B joins: the drive's folder proposed by its place, the crate by its name; files found by name and hints; another recording of the same name asked about", async () => {
    const plan = await api("B", "/api/sync/join/plan", { folder: cloud.replica("B") });
    assert.strictEqual(plan.http, 200, JSON.stringify(plan));
    const rT = plan.roots.find((r) => r.uid === U_T), rC = plan.roots.find((r) => r.uid === U_C);
    assert.strictEqual(rT.proposed_path, TECHNO("B"), JSON.stringify(rT));
    assert.deepStrictEqual(rT.others, [{ machine_name: "Studio-A", path: TECHNO("A"), cloud: { provider: "gdrive", rel: "Music/Techno" } }]);
    assert.ok(rT.match_count >= 1, JSON.stringify(rT));
    assert.strictEqual(rC.proposed_path, CRATE_B, JSON.stringify(rC));
    assert.strictEqual(rC.match_count, 2, "Deep Space and the right Same.wav: " + JSON.stringify(rC));
    assert.deepStrictEqual(plan.files_ambiguous, [{ key: `@${U_C}/Intro.wav`, candidates: [path.join(CRATE_B, "x", "Intro.wav")] }]);
    const st = await api("B", "/api/sync/join/apply", { folder: cloud.replica("B"), roots: { [U_T]: TECHNO("B"), [U_C]: CRATE_B },
      files: { [`@${U_C}/Intro.wav`]: null }, scope: { settings: true, playlists: true, files: true }, private_links: "declined", bulk: "ask" });
    assert.strictEqual(st.http, 200, JSON.stringify(st));
    assert.strictEqual(st.enabled, true);
    const left = await conflicts("B");
    if (left.length) await api("B", "/api/sync/conflicts/resolve", { items: left.map((i) => ({ id: i.id, pick: "remote" })) });
    const deepB = TECHNO("B", "deep dive master.wav");
    await settle("B has A's pin, cues and marks on its own files", async () => {
      const rb = await raw("B");
      return rb.assigned["1001"] === deepB && cuesOf(rb, deepB) && (rb.no_sc || {})["x:" + path.join(CRATE_B, "b", "Same.wav")];
    });
    const rb = await raw("B");
    assert.deepStrictEqual(plain(cuesOf(rb, deepB)), plain(CUES_A));
    const noSc = Object.keys(rb.no_sc || {}).map((k) => path.relative(CRATE_B, k.slice(2))).filter((k) => !k.startsWith("..")).sort();
    assert.deepStrictEqual(noSc, ["Deep Space.wav", path.join("b", "Same.wav")], "the right files, and not the other Intro.wav");
    assert.deepStrictEqual(rb.collection.roots.map((r) => [r.path, r.uid]).sort(), [[CRATE_B, U_C], [TECHNO("B"), U_T]].sort());
    assert.ok((await status("B")).dormant.files >= 1, "A's Intro.wav mark waits for a file");
    assert.ok((await readFolderDoc("B", "shared/files")).data.f[`@${U_C}/Intro.wav`].no_sc, "and stays in the folder");
  });

  if (!WIN) await step("B: the file only in the cloud is listed as such, never read", async () => {
    const p = TECHNO("B", "Cloud Only.wav");
    const coll = await api("B", "/api/collection/view", {});
    const row = coll.files.find((f) => f.path === p);
    assert.ok(row, "listed");
    assert.deepStrictEqual([!!row.cloud_only, !!row.unprobed], [true, true], JSON.stringify(row));
    const av = await api("B", "/api/collection/availability");
    assert.deepStrictEqual([av.roots[U_T].online_only, av.roots[U_T].lease, av.roots[U_T].cloud && av.roots[U_T].cloud.provider], [1, true, "gdrive"]);
    assert.strictEqual((await raw("B")).dur_cache[p], undefined, "never probed");
    assert.strictEqual(fs.statSync(p).blocks, 0, "nothing downloaded it");
  });

  await step("edits on both at once, and the same file's cues on both: asked, answered, the same everywhere", async () => {
    await settle("quiet before the edits");
    cloud.pause("A"); cloud.pause("B");
    await Promise.all([
      api("A", "/api/override", { id: 1002, status: "missing" }),
      api("A", "/api/track/cues", { path: TECHNO("A", "Kick Loop.wav"), cues: [{ kind: "hot", slot: 1, ms: 2000 }] }),
      api("B", "/api/override", { id: 1003, status: "have" }),
      api("B", "/api/track/cues", { path: TECHNO("B", "Kick Loop.wav"), cues: [{ kind: "hot", slot: 1, ms: 3000 }] }),
    ]);
    await waitFor("both wrote their files document", async () => {
      for (const n of ["A", "B"]) { const s = await status(n); if (s.syncing || s.pending) return false; }
      const fa = await readFolderDoc("A", "shared/files"), fb = await readFolderDoc("B", "shared/files");
      const k = `@${U_T}/Kick Loop.wav`;
      return fa && fb && fa.data.f[k] && fb.data.f[k] && fa.data.f[k].cues[0].ms === 2000 && fb.data.f[k].cues[0].ms === 3000;
    });
    cloud.pause("A", false); cloud.pause("B", false);
    let asked;
    await waitFor("one computer asks about the cues", async () => {
      for (const n of ["A", "B"]) {
        const c = (await conflicts(n)).filter((i) => i.doc === "shared/files" && /Kick Loop/.test(i.key));
        if (c.length) { asked = { n, c }; return true; }
      }
      return false;
    }, 30000);
    const want = asked.n === "A" ? 2000 : 3000;   // the one asked keeps its own
    const res = await api(asked.n, "/api/sync/conflicts/resolve", { items: asked.c.map((i) => ({ id: i.id, pick: "local" })) });
    assert.strictEqual(res.http, 200, JSON.stringify(res));
    const kick = { A: TECHNO("A", "Kick Loop.wav"), B: TECHNO("B", "Kick Loop.wav") };
    await settle("the same everywhere", async () => {
      for (const n of ["A", "B"]) {
        const st = await raw(n), c = cuesOf(st, kick[n]);
        if (!c || c[0].ms !== want || st.overrides["1002"] !== "missing" || st.overrides["1003"] !== "have") return false;
        if ((await conflicts(n)).length) return false;
      }
      return true;
    });
  });

  await step("leases: while A renames in the drive's folder, B's file operations there get 423 (naming A); free again once A is done", async () => {
    await settle("quiet before the rename");
    const r = await api("A", "/api/rename", { pattern: "at", keys: [DEEP] });
    assert.strictEqual(r.http, 200, JSON.stringify(r).slice(0, 400));
    assert.strictEqual(r.rename_report.done, 1, JSON.stringify(r.rename_report));
    assert.ok(fs.existsSync(TECHNO("A", "Artist - Deep Dive.wav")) && !fs.existsSync(DEEP));
    // A keeps its lease a moment for the next operation: its claim reaches B through the drive
    const claim = path.join(SYNC("B"), ...L.claimFile(U_T, ids.A).split("/"));
    await waitFor("A's claim on B", () => fs.existsSync(claim), 3000);
    const junk = TECHNO("B", "Junk.wav");
    const locked = await api("B", "/api/collection/delete", { file: junk });
    assert.strictEqual(locked.http, 423, JSON.stringify(locked));
    assert.deepStrictEqual([locked.error, locked.machine_name, locked.op], ["sync_locked", "Studio-A", "rename"]);
    assert.ok(fs.existsSync(junk), "nothing done");
    await waitFor("A's claim gone on B", () => !fs.existsSync(claim), 20000);
    const ok = await api("B", "/api/collection/delete", { file: junk });
    assert.strictEqual(ok.http, 200, JSON.stringify(ok).slice(0, 400));
    assert.strictEqual(ok.delete_report.done, 1);
    await waitFor("the deletion reaches A", () => !fs.existsSync(TECHNO("A", "Junk.wav")), 15000);
  });

  await step("A's rename reaches B: B's pin and cues follow the file once the drive brought it (moves.json)", async () => {
    const moves = (await readFolderDoc("A", "shared/moves")).data.m;
    assert.ok(Object.values(moves).some((e) => e.machine === ids.A && e.kind === "rename"
      && e.from === `@${U_T}/deep dive master.wav` && e.to === `@${U_T}/Artist - Deep Dive.wav`), JSON.stringify(moves));
    const now = TECHNO("B", "Artist - Deep Dive.wav"), was = TECHNO("B", "deep dive master.wav");
    await settle("B followed", async () => {
      const rb = await raw("B");
      return rb.assigned["1001"] === now && cuesOf(rb, now) && !cuesOf(rb, was) && fs.existsSync(now) && !fs.existsSync(was);
    });
    assert.deepStrictEqual(plain(cuesOf(await raw("B"), now)), plain(CUES_A));
    const t = (await readFolderDoc("B", "shared/tracks")).data.t;
    assert.deepStrictEqual(t["1001"].pin, { file: `@${U_T}/Artist - Deep Dive.wav`, by_hand: true });
  });

  await step("both computers change one music file at once: the drive's conflict copy is listed on both, resolved once, the same everywhere", async () => {
    await settle("quiet before the music conflict");
    cloud.pause("A"); cloud.pause("B");
    const mine = path.join(T, "kick-A.wav"), theirs = path.join(T, "kick-B.wav");
    wav(mine, 1.2, 250); wav(theirs, 1.4, 260);
    fs.copyFileSync(mine, TECHNO("A", "Kick Loop.wav"));   // edited in another program on each computer
    fs.copyFileSync(theirs, TECHNO("B", "Kick Loop.wav"));
    cloud.pause("A", false); cloud.pause("B", false);
    const copy = (n) => TECHNO(n, "Kick Loop (1).wav");
    await waitFor("the drive's conflict copy on both", () => ["A", "B"].every((n) => same(copy(n), theirs) && same(TECHNO(n, "Kick Loop.wav"), mine)), 20000);
    for (const n of ["A", "B"]) {
      await waitFor(n + " lists it", async () => {
        const items = (await api(n, "/api/sync/audio-conflicts")).items || [];
        const it = items.find((i) => i.path === copy(n));
        return it && it.original === TECHNO(n, "Kick Loop.wav") && it.original_exists && it.root_uid === U_T && it.pattern === "numbered";
      }, 15000);
    }
    await settle("quiet before resolving");
    const res = await api("A", "/api/sync/audio-conflicts/resolve", { items: [{ path: copy("A"), action: "keep_copy" }] });
    assert.strictEqual(res.http, 200, JSON.stringify(res));
    assert.deepStrictEqual(res.report.errors, [], JSON.stringify(res.report));
    assert.ok(same(TECHNO("A", "Kick Loop.wav"), theirs) && !fs.existsSync(copy("A")));
    assert.ok(same(path.join(DATA_A, "sync-conflicts", "audio", "Kick Loop.wav"), mine), "A's own version is set aside, not deleted");
    await settle("the same everywhere", async () => {
      for (const n of ["A", "B"]) {
        if (!same(TECHNO(n, "Kick Loop.wav"), theirs) || fs.existsSync(copy(n))) return false;
        if (((await api(n, "/api/sync/audio-conflicts")).items || []).some((i) => i.root_uid === U_T)) return false;
      }
      return true;
    });
  });

  await step("nothing lost: every music file on both computers, no temp file left", async () => {
    const list = (d) => {
      const out = [];
      const walk = (x, rel) => { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const r = rel ? rel + "/" + e.name : e.name; if (e.isDirectory()) walk(path.join(x, e.name), r); else out.push(r); } };
      walk(d, "");
      return out.sort();
    };
    const want = ["Artist - Deep Dive.wav", "Cloud Only.wav", "Kick Loop.wav"];
    assert.deepStrictEqual(list(TECHNO("A")), want);
    assert.deepStrictEqual(list(TECHNO("B")), want);
    assert.deepStrictEqual(list(CRATE_A), ["2026/Deep Space.wav", "Intro.wav", "Live/Same.wav"]);
    assert.deepStrictEqual(list(CRATE_B), ["Deep Space.wav", "a/Same.wav", "b/Same.wav", "x/Intro.wav"]);
    assert.ok(!list(SYNC("A")).some((f) => /\.tmp|\(1\)|conflicted copy/.test(f)), list(SYNC("A")).join(", "));
    // Junk.wav went to B's backups by B's own delete (with an Undo): nowhere else
    assert.ok(fs.readdirSync(path.join(DATA_B, "originals"), { recursive: true }).some((f) => /Junk\.wav$/.test(String(f))));
  });

  await stop("A");
  await stop("B");
  await cloud.stop();

  await step("the databases pass quick_check", async () => {
    for (const p of [path.join(DATA_A, "djhq.db"), path.join(DATA_B, "djhq.db")]) {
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
