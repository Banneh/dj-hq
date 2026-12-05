/* A pretend cloud drive for the sync integration test (scripts/test-sync-int.js): one folder per
 * computer (its replica, the "My Drive" a real client keeps), a server copy in memory, and a loop
 * that carries changes between them the way real clients do, trouble included:
 *
 *   - delays and reordering: every download waits a random time, files arrive in any order;
 *   - conflicts: a file changed here while the server has a newer version becomes a conflict
 *     copy ("name (1).json", "name (host's conflicted copy …).json" or "name 2.json"); the
 *     server's version replaces it here;
 *   - cut-off files (half the file first, the rest later), iCloud ".name.icloud" stubs in place
 *     of a file, reads that never end (the server's DJHQ_SYNC_TEST_HANG_FILE hook);
 *   - the folder vanishing for a while, the manifest arriving last, case-only renames;
 *   - a file only in the cloud on one computer ("Free up space"): a sparse file of its size, no
 *     blocks on disk (evict), which the client never uploads.
 *
 * FAKE_CLOUD_LOG=1 prints what it does as it goes; FAKE_CLOUD_VERBOSE=1 adds every upload and
 * download. Only temp folders; nothing here touches anything outside them. */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const hash = (b) => crypto.createHash("sha1").update(b).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** a rename or delete again while another program holds the file a moment (Windows: the DJ HQ
 *  reading it, a virus scanner): EPERM, EBUSY, EACCES; up to about three seconds */
function held(fn) {
  for (let i = 0; ; i++) {
    try { return fn(); }
    catch (e) {
      if (i >= 60 || !["EPERM", "EBUSY", "EACCES"].includes(e && e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}
const renameSync = (a, b) => held(() => fs.renameSync(a, b));
const unlinkSync = (p) => held(() => fs.unlinkSync(p));
const rnd = (a, b) => a + Math.floor(Math.random() * Math.max(1, b - a + 1));
const ourTemp = (name) => /^\.~.+\.tmp$/.test(name) || /\.tmp$/.test(name);
const stubOf = (rel) => { const d = path.posix.dirname(rel), b = path.posix.basename(rel); return (d === "." ? "" : d + "/") + "." + b + ".icloud"; };
/** the file is there under exactly this name (a file system that ignores case finds "a.json" for "A.json") */
const exact = (p) => { try { return fs.readdirSync(path.dirname(p)).includes(path.basename(p)); } catch { return false; } };
/** the name a file has in the folder in another letter case, else null */
const otherCase = (p) => {
  const b = path.basename(p), lb = b.toLowerCase();
  try { return fs.readdirSync(path.dirname(p)).find((n) => n !== b && n.toLowerCase() === lb) || null; } catch { return null; }
};

class FakeCloud {
  /** names: the computers; root: a temp folder (replicas in root/<name>/My Drive) */
  constructor(root, names, o = {}) {
    this.root = root;
    this.server = new Map();   // rel -> {content: Buffer, ver, deleted?}
    this.ver = 0;
    this.reps = new Map();
    this.tick = o.tick ?? 40;
    this.log = [];
    for (const n of names) {
      const dir = path.join(root, n, "My Drive");
      fs.mkdirSync(dir, { recursive: true });
      this.reps.set(n, {
        name: n, dir, hangFile: path.join(root, n + "-hang.txt"),
        known: new Map(),       // rel -> {ver, hash}: the server version this replica's file is
        inflight: new Set(),    // rels being delivered (cut off / stubbed / hanging)
        paused: false, vanished: null,
        o: { delay: [20, 120], mode: "normal", copyStyle: "(1)", manifestLast: false, ...(o.replica || {}) },
      });
      fs.writeFileSync(path.join(root, n + "-hang.txt"), "");
    }
    this.running = false;
    this.pending = 0;   // deliveries in flight
  }
  replica(n) { return this.reps.get(n).dir; }
  hangFile(n) { return this.reps.get(n).hangFile; }
  /** delivery options of a replica: {delay: [min, max], mode: normal|truncate|stub|hang, copyStyle,
   *  manifestLast (+ manifestDelay ms)}; `paused`: the client stops carrying anything */
  set(n, o) { Object.assign(this.reps.get(n).o, o); }
  pause(n, on = true) { this.reps.get(n).paused = on; }
  note(s) { this.log.push(s); if (process.env.FAKE_CLOUD_LOG) console.log("  [cloud] " + s); }

  start() { this.running = true; this.loop = this.run(); }
  async stop() { this.running = false; await this.loop; }
  async run() {
    while (this.running) {
      for (const r of this.reps.values()) { try { this.upload(r); } catch (e) { this.note(`${r.name} upload: ${e.message}`); } }
      for (const r of this.reps.values()) { try { this.download(r); } catch (e) { this.note(`${r.name} download: ${e.message}`); } }
      await sleep(this.tick);
    }
  }
  /** nothing on its way anywhere (every replica has the server's versions) */
  idle() {
    if (this.pending) return false;
    for (const r of this.reps.values()) {
      if (r.paused || r.vanished) continue;
      for (const [rel, s] of this.server) {
        const k = r.known.get(rel);
        if (s.deleted ? (k && !k.deleted) : (!k || k.ver !== s.ver)) return false;
      }
      if (this.scan(r).some(([rel, b]) => { const k = r.known.get(rel); return !k || k.hash !== hash(b); })) return false;
    }
    return true;
  }

  /** the files of a replica: [rel ("/"), content] (temp files, stubs and deliveries in flight left out) */
  scan(r) {
    const out = [];
    const walk = (d, rel) => {
      let ents;
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const rr = rel ? rel + "/" + e.name : e.name;
        if (e.isDirectory()) { walk(path.join(d, e.name), rr); continue; }
        if (ourTemp(e.name) || /^\..+\.icloud$/.test(e.name) || r.inflight.has(rr)) continue;
        // only in the cloud here: the client knows it is the server's version, nothing is read
        if (r.evicted && r.evicted.has(rr)) { const s = this.server.get(rr); if (s && !s.deleted) out.push([rr, s.content]); continue; }
        try { out.push([rr, fs.readFileSync(path.join(d, e.name))]); } catch { /* gone meanwhile */ }
      }
    };
    walk(r.dir, "");
    return out;
  }
  copyName(r, rel) {
    const ext = path.posix.extname(rel), stem = rel.slice(0, rel.length - ext.length);
    for (let i = 1; ; i++) {
      const name = r.o.copyStyle === "conflicted copy" ? `${stem} (${r.name}'s conflicted copy 2026-12-05${i > 1 ? " " + i : ""})${ext}`
        : r.o.copyStyle === "name 2" ? `${stem} ${i + 1}${ext}` : `${stem} (${i})${ext}`;
      if (!this.server.has(name) || this.server.get(name).deleted) return name;
    }
  }
  upload(r) {
    if (r.paused || r.vanished) return;
    const files = this.scan(r);
    const here = new Set(files.map(([rel]) => rel));
    const gone = [...r.known.keys()].filter((rel) => !r.known.get(rel).deleted && !here.has(rel) && !r.inflight.has(rel)
      && !fs.existsSync(path.join(r.dir, ...stubOf(rel).split("/"))));
    for (const [rel, b] of files) {
      const k = r.known.get(rel), h = hash(b);
      if (k && !k.deleted && k.hash === h) continue;
      // a case-only rename: the old name is gone and the same bytes are here under another case
      const twin = (!k || k.deleted) && gone.find((g) => g.toLowerCase() === rel.toLowerCase() && r.known.get(g).hash === h);
      if (twin) {
        const s = this.server.get(twin);
        this.server.set(twin, { deleted: true, ver: ++this.ver });
        this.server.set(rel, { content: s && !s.deleted ? s.content : b, ver: ++this.ver, renamedFrom: twin });
        r.known.set(twin, { deleted: true, ver: this.server.get(twin).ver });
        r.known.set(rel, { ver: this.server.get(rel).ver, hash: h });
        gone.splice(gone.indexOf(twin), 1);
        this.note(`${r.name}: renamed ${twin} -> ${rel}`);
        continue;
      }
      const s = this.server.get(rel);
      if (s && !s.deleted && (!k || k.ver !== s.ver) && hash(s.content) !== h) {
        // changed here while the server has a newer version: a conflict copy, the server's stays
        const cn = this.copyName(r, rel);
        this.server.set(cn, { content: b, ver: ++this.ver });
        r.known.set(rel, { ver: -1, hash: "" });   // the server's version comes down over it
        this.note(`${r.name}: conflict on ${rel} -> ${cn}`);
        continue;
      }
      this.server.set(rel, { content: b, ver: ++this.ver });
      r.known.set(rel, { ver: this.ver, hash: h });
      if (process.env.FAKE_CLOUD_VERBOSE) this.note(`${r.name}: up ${rel} v${this.ver} (known before: ${k ? (k.deleted ? "deleted " : "") + "v" + k.ver : "none"})`);
    }
    for (const rel of gone) {
      const s = this.server.get(rel), k = r.known.get(rel);
      if (s && !s.deleted && s.ver === k.ver) {
        this.server.set(rel, { deleted: true, ver: ++this.ver });
        this.note(`${r.name}: deleted ${rel}`);
        r.known.set(rel, { deleted: true, ver: s.ver });
        continue;
      }
      // deleted here while the server has a newer version: the deletion loses, as with a real
      // client, and the newer version comes back down (known stays the old version)
      if (process.env.FAKE_CLOUD_VERBOSE) this.note(`${r.name}: gone ${rel}, not deleted (server ${s ? (s.deleted ? "deleted " : "") + "v" + s.ver : "none"}, known v${k.ver})`);
      r.known.set(rel, { deleted: true, ver: k.ver });
    }
  }
  download(r) {
    if (r.paused || r.vanished) return;
    const due = [];
    for (const [rel, s] of this.server) {
      const k = r.known.get(rel);
      if (r.inflight.has(rel)) continue;
      if (s.deleted ? (!k || k.deleted) : (k && k.ver === s.ver)) continue;
      due.push([rel, s]);
    }
    if (!due.length) return;
    for (const [rel, s] of due) {
      r.inflight.add(rel);
      this.pending++;
      // the manifest of a folder this replica doesn't have yet comes last
      const last = r.o.manifestLast && /djhq-sync\.json$/.test(rel) && !fs.existsSync(path.join(r.dir, ...rel.split("/")));
      const wait = rnd(r.o.delay[0], r.o.delay[1]) + (last ? r.o.manifestDelay || 2500 : 0);
      setTimeout(() => this.deliver(r, rel, s).catch((e) => this.note(`${r.name} deliver ${rel}: ${e.message}`))
        .finally(() => { r.inflight.delete(rel); this.pending--; }), wait);
    }
  }
  async deliver(r, rel, s) {
    const p = path.join(r.dir, ...rel.split("/"));
    const cur = this.server.get(rel);
    if (cur !== s) return;   // a newer version is on its way
    if (r.vanished) return;
    const k = r.known.get(rel);
    if (s.deleted) {
      // only the file of exactly this name (on a file system that ignores case, "a.json" is
      // "A.json": a case-only rename's delete must not take the renamed file)
      if (exact(p)) {
        const local = fs.readFileSync(p);
        if (k && !k.deleted && k.hash && hash(local) !== k.hash) return;   // changed here: uploaded first
        unlinkSync(p);
      }
      r.known.set(rel, { deleted: true, ver: s.ver });
      return;
    }
    if (s.renamedFrom && !exact(p)) {
      // the other replica's case-only rename: renamed here too
      const was = otherCase(p);
      if (was) renameSync(path.join(path.dirname(p), was), p);
    }
    let local = null;
    if (exact(p)) { try { local = fs.readFileSync(p); } catch { /* none */ } }
    // changed here since: the upload makes it a conflict copy first
    if (local && k && !k.deleted && k.hash && hash(local) !== k.hash) return;
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const mode = /\.json$/.test(rel) && !/djhq-sync\.json$/.test(rel) ? r.o.mode : "normal";
    let during = local;   // what the file is while the download runs
    if (mode === "truncate") {
      during = s.content.subarray(0, Math.max(1, Math.floor(s.content.length / 2)));
      fs.writeFileSync(p, during);
      await sleep(rnd(300, 900));
    } else if (mode === "stub") {
      try { unlinkSync(p); } catch { /* none */ }
      during = null;
      const st = path.join(r.dir, ...stubOf(rel).split("/"));
      fs.writeFileSync(st, "stub");
      await sleep(rnd(400, 1200));
      try { unlinkSync(st); } catch { /* gone */ }
    } else if (mode === "hang") {
      const re = rel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$";
      fs.writeFileSync(r.hangFile, re);
      await sleep(rnd(1500, 2500));
      fs.writeFileSync(r.hangFile, "");
    }
    if (mode !== "normal") {
      // written here meanwhile (from an older version): left for the upload, which makes it a conflict copy
      let now = null;
      if (exact(p)) { try { now = fs.readFileSync(p); } catch { /* none */ } }
      if (during === null ? now !== null : now === null || Buffer.compare(now, during) !== 0) return;
    }
    // the download it began is finished even when a newer version came meanwhile (that one comes
    // next): a client never leaves half a file or a stub behind for good
    const tmp = p + "." + process.pid + ".fake.tmp";
    fs.writeFileSync(tmp, s.content);
    renameSync(tmp, p);
    if (r.evicted) r.evicted.delete(rel);   // a newer version brought down: on the disk again
    // a file system that ignores case keeps the spelling it had: the server's
    if (!exact(p)) { const was = otherCase(p); if (was) renameSync(path.join(path.dirname(p), was), p); }
    r.known.set(rel, { ver: s.ver, hash: hash(s.content) });
    if (process.env.FAKE_CLOUD_VERBOSE) this.note(`${r.name}: down ${rel} v${s.ver}`);
  }

  /** the replica's sync folder goes away (an unmounted drive, a client re-syncing) */
  vanish(n) {
    const r = this.reps.get(n);
    const d = path.join(r.dir, "DJ HQ Sync");
    r.vanished = path.join(this.root, n + "-vanished-" + Date.now());
    renameSync(d, r.vanished);
    this.note(`${n}: folder vanished`);
  }
  restore(n) {
    const r = this.reps.get(n);
    renameSync(r.vanished, path.join(r.dir, "DJ HQ Sync"));
    r.vanished = null;
    this.note(`${n}: folder back`);
  }
  /** a file of a replica only in the cloud from now on ("Free up space"): a sparse file of the same
   *  size (no blocks on disk; statAvailability says online_only), never uploaded. Not on Windows:
   *  its stat has no block count there. */
  evict(n, rel) {
    const r = this.reps.get(n);
    const p = path.join(r.dir, ...rel.split("/"));
    const size = fs.statSync(p).size;
    unlinkSync(p);
    const fd = fs.openSync(p, "w");
    try { fs.ftruncateSync(fd, size); } finally { fs.closeSync(fd); }
    (r.evicted || (r.evicted = new Set())).add(rel);
  }
  /** a file straight into the server copy (another computer's write, made up by the test) */
  put(rel, content) { this.server.set(rel, { content: Buffer.from(content), ver: ++this.ver }); }
  /** rename a file of a replica by its case only (what some clients do) */
  caseRename(n, rel, to) {
    const r = this.reps.get(n);
    const a = path.join(r.dir, ...rel.split("/")), b = path.join(r.dir, ...to.split("/"));
    const tmp = a + ".case.tmp";
    renameSync(a, tmp);   // two steps: a file system that ignores case may refuse a direct one
    renameSync(tmp, b);
  }
  /** the server's files whose name says they are conflict copies */
  copies() { return [...this.server.entries()].filter(([rel, s]) => !s.deleted && /\(\d+\)\.json$|conflicted copy|\s\d+\.json$/.test(rel)).map(([rel]) => rel); }
}

module.exports = { FakeCloud, hash };
