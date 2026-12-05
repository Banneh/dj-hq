/* Two headless DJ HQ servers ("Studio-A" and "Laptop-B"), each with its own data folder
 * (DJHQ_DATA_DIR), port and replica of a pretend Google Drive (fake-cloud.js, DJHQ_CLOUD_ROOTS)
 * that holds the sync folder AND a music folder: the world of scripts/test-sync-e2e.js and of the
 * sync screenshots against a real engine (scripts/screens-sync-e2e.js).
 *
 *   const W = createWorld();  W.cloud.start();  await W.start("A");  await W.api("A", "/api/…", body)
 *
 * The drive's music ("Music/Techno", made on A; the drive brings it to B) and a crate outside it,
 * laid out one way on A and another on B (plus a file of the same name that is another recording).
 * Only temp folders, synthetic WAVs (made here, no ffmpeg needed) and a rekordbox path that doesn't
 * exist. The servers run as node (under Electron too: ELECTRON_RUN_AS_NODE). */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const cp = require("child_process");
const { FakeCloud } = require("./fake-cloud");

const ROOT = path.resolve(__dirname, "..", "..");
const D = require(path.join(ROOT, "dist/syncdir.js"));
const WIN = process.platform === "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.unref(); s.on("error", rej);
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
});
async function waitFor(what, fn, ms = 30000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < ms) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    await sleep(120);
  }
  throw new Error(`timed out waiting for ${what} (last: ${last instanceof Error ? last.stack : JSON.stringify(last)})`);
}

/** the leases in seconds, not minutes: a claim settles in 0.3 s and is kept 4 s after an operation */
const LEASE_TIMING = { settleMs: 300, ttlMs: 30000, renewMs: 5000, recheckMs: 600, lingerMs: 4000, pollMs: 150, ioTimeoutMs: 3000 };
const NAMES = { A: "Studio-A", B: "Laptop-B" };

/** The world, in a new temp folder (`o.prefix`; `o.prefs`: both data folders' preferences);
 *  nothing runs until cloud.start() and start(name). */
function createWorld(o = {}) {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), o.prefix || "djhq-sync-e2e-"));
  const cloud = new FakeCloud(path.join(T, "cloud"), ["A", "B"], { tick: 30, replica: { delay: [10, 60] } });
  const SYNC = (n) => path.join(cloud.replica(n), "DJ HQ Sync");
  const TECHNO = (n, ...f) => path.join(cloud.replica(n), "Music", "Techno", ...f);
  const TECH_REL = (f) => "Music/Techno/" + f;
  // a folder outside the drive on both computers, its files laid out another way on B
  const CRATE_A = path.join(T, "music-A", "Crate"), CRATE_B = path.join(T, "music-B", "Crate");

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
  const seed = (name, st) => {
    const d = path.join(T, "data-" + name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "state.json"), JSON.stringify(st));
    if (o.prefs) fs.writeFileSync(path.join(d, "prefs.json"), JSON.stringify(o.prefs));   // e.g. no tour, What's new seen
    return d;
  };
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

  const SRV = {};
  /** start (or start again, on its port) server A or B; `opts.leaseTiming` replaces LEASE_TIMING's numbers */
  async function start(name, opts = {}) {
    const prev = SRV[name];
    const port = prev ? prev.port : await freePort();
    const env = {
      ...process.env,
      DJHQ_DATA_DIR: name === "A" ? DATA_A : DATA_B, DJHQ_PORT: String(port),
      DJHQ_CLOUD_ROOTS: JSON.stringify([{ provider: "gdrive", path: cloud.replica(name), label: "My Drive" }]),
      DJHQ_SYNC_MACHINE_NAME: NAMES[name],
      DJHQ_SYNC_DEBOUNCE_MS: "250", DJHQ_SYNC_MAX_WAIT_MS: "1500", DJHQ_SYNC_POLL_MS: "350", DJHQ_SYNC_WATCH_MS: "150",
      DJHQ_SYNC_TIMEOUT_MS: "1500", DJHQ_SYNC_GRACE_MS: "5000", DJHQ_SYNC_COPY_GRACE_MS: "2500",
      DJHQ_SYNC_BACKUP_EVERY_MS: "0", DJHQ_SYNC_LIST_TTL_MS: "100",
      DJHQ_SYNC_LEASE_TIMING: JSON.stringify({ ...LEASE_TIMING, ...(opts.leaseTiming || {}) }),
      DJHQ_RB_DB: path.join(T, "no-rekordbox-" + name, "master.db"),   // never the real rekordbox library
      ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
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
  /** a GET (no body) or a JSON POST; the answer with its HTTP status as `http` */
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
  /** the leases' claims in a computer's copy of the sync folder */
  const claimsIn = (who) => { try { return fs.readdirSync(path.join(SYNC(who), "locks")).filter((f) => f.endsWith(".json")); } catch { return []; } };
  /** quiet, three times in a row: the drive has carried everything, both computers are done (no
   *  round, nothing pending; synced, or waiting for an answer), nobody holds a lease (one lingers a
   *  few seconds after an operation, for the next one) and `extra` holds. A timeout says what was
   *  last found not quiet. */
  async function settle(what, extra = async () => true, ms = 45000) {
    let n = 0, why = "";
    try {
      await waitFor(what, async () => {
        why = cloud.idle() ? "" : "the drive is carrying files";
        const held = Object.keys(SRV).filter((name) => claimsIn(name).length);
        if (!why && held.length) why = "a lease's claim in " + held.join(", ");
        for (const name of Object.keys(SRV)) {
          if (why || SRV[name].exited) continue;
          const st = await status(name);
          if (st.enabled && (st.syncing || st.pending || !["synced", "conflicts"].includes(st.state)))
            why = `${name}: ${st.state}${st.syncing ? ", a round running" : ""}${st.pending ? ", a change pending" : ""}${st.error ? " (" + st.error + ")" : ""}`;
        }
        if (!why && !(await extra())) why = "the test's own condition";
        n = why ? 0 : n + 1;
        return n >= 3;
      }, ms);
    } catch (e) { throw new Error(`${e.message}; not quiet: ${why}`); }
  }
  const readFolderDoc = async (who, doc) => {
    const r = await D.readDoc(SYNC(who), doc, { timeoutMs: 2000 });
    return r.state === "ok" ? r.env : null;
  };
  /** stop both servers and the drive; the temp folder goes unless `keep` */
  async function close(keep = false) {
    for (const n of Object.keys(SRV)) { try { await stop(n); } catch { /* gone */ } }
    try { await cloud.stop(); } catch { /* stopped */ }
    if (keep) return false;
    try { fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); return true; } catch { return false; }
  }

  return {
    T, cloud, SYNC, TECHNO, TECH_REL, CRATE_A, CRATE_B, DEEP, KICK, U_T, U_C, LIB_A, LIB_B, DATA_A, DATA_B,
    SRV, start, stop, api, status, raw, conflicts, claimsIn, settle, readFolderDoc, close,
  };
}

module.exports = { createWorld, wav, same, bytes, waitFor, sleep, WIN, NAMES, LEASE_TIMING };
