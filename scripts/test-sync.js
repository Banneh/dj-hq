/* Offline checks of the cloud-folder sync core: the three-way merge (src/syncmerge.ts), the
 * sync folder's files and documents (src/syncdir.ts), the codec and the resolver
 * (src/syncdocs.ts), cloud folder detection (src/cloudroots.ts), this computer's id (store.ts)
 * and the uids of music folders and playlists.
 *
 *   npm run test:sync
 *
 * Everything runs in temp folders and on made-up states, paths and listings: the only audio is
 * the test's own sine waves, no real data folder, rekordbox database or cloud folder is touched. Other OSes' paths
 * and cloud folders are played through an in-memory file system (memFs). */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const core = require("../dist/core");
const store = require("../dist/store");
const M = require("../dist/syncmerge");
const D = require("../dist/syncdir");
const S = require("../dist/syncdocs");
const C = require("../dist/cloudroots");
const U = require("../dist/uid");
const { syncsLibrary } = require("../dist/trackid");

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-sync-test-"));
let tmpN = 0;
const tmpDir = (name) => { const d = path.join(TMP, `${++tmpN}-${name}`); fs.mkdirSync(d, { recursive: true }); return d; };
const clone = (v) => JSON.parse(JSON.stringify(v));
const DOC = D.DOC;

/** An in-memory file system (syncdir.SyncFs), POSIX or Windows flavour. Entries: path -> text
 *  (a file), {dir: true}, or {size, blocks, noBlocks, content, hang, hangStat}. `caseless`: names
 *  compare without case (macOS by default; the Windows flavour unless `caseless: false`, a folder
 *  that tells case apart there: WSL's, one with NTFS's per-folder case sensitivity on, a Samba
 *  share); `keepCase`: a rename that changes only the case keeps the old spelling (some file
 *  systems do). */
function memFs(entries = {}, { win = false, caseless = win } = {}) {
  const P = win ? path.win32 : path.posix;
  const key = (p) => { let s = P.resolve(p); if (s.length > P.parse(s).root.length) s = s.replace(/[\\/]+$/, ""); return caseless ? s.toLowerCase() : s; };
  const m = new Map();
  const err = (code, p) => Object.assign(new Error(code + ": " + p), { code });
  const mkdirs = (d) => { for (;;) { const k = key(d); if (m.has(k)) return; m.set(k, { name: P.resolve(d), dir: true }); const up = P.dirname(d); if (up === d) return; d = up; } };
  const put = (p, e) => { mkdirs(P.dirname(P.resolve(p))); m.set(key(p), { ...e, name: P.resolve(p) }); };
  for (const [p, v] of Object.entries(entries)) put(p, typeof v === "string" ? { content: v } : v);
  const x = {
    m, put, calls: [], failRename: 0, failRenameCode: "EBUSY", keepCase: false,
    async stat(p) {
      x.calls.push(["stat", p]);
      const e = m.get(key(p));
      if (!e) throw err("ENOENT", p);
      if (e.hangStat) return new Promise(() => {});
      const size = e.dir ? 0 : (e.size ?? Buffer.byteLength(e.content || ""));
      return { isFile: () => !e.dir, isDirectory: () => !!e.dir, size, mtimeMs: e.mtimeMs ?? 1000,
               ...(e.noBlocks ? {} : { blocks: e.blocks ?? (e.dir ? 0 : Math.ceil(size / 512)) }) };
    },
    async readFile(p, o) {
      x.calls.push(["readFile", p]);
      const e = m.get(key(p));
      if (!e) throw err("ENOENT", p);
      if (e.dir) throw err("EISDIR", p);
      if (e.hang) return new Promise((_, rej) => o?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { code: "ABORT_ERR" }))));
      return Buffer.from(e.content || "");
    },
    async writeFile(p, d) { x.calls.push(["writeFile", p]); if (!m.has(key(P.dirname(P.resolve(p))))) throw err("ENOENT", p); put(p, { content: String(d) }); },
    async rename(a, b) {
      x.calls.push(["rename", a, b]);
      if (x.failRename > 0) { x.failRename--; throw err(x.failRenameCode, b); }
      const e = m.get(key(a));
      if (!e) throw err("ENOENT", a);
      if (x.keepCase && key(a) === key(b)) return;
      m.delete(key(a)); put(b, e);
    },
    async unlink(p) { x.calls.push(["unlink", p]); if (!m.delete(key(p))) throw err("ENOENT", p); },
    async mkdir(p) { mkdirs(P.resolve(p)); },
    async readdir(p) {
      x.calls.push(["readdir", p]);
      const k = key(p), e = m.get(k);
      if (!e) throw err("ENOENT", p);
      if (!e.dir) throw err("ENOTDIR", p);
      const out = [];
      for (const [ck, ce] of m) if (ck !== k && key(P.dirname(ce.name)) === k) out.push({ name: P.basename(ce.name), isFile: () => !ce.dir, isDirectory: () => !!ce.dir });
      return out;
    },
  };
  return x;
}
const dirE = { dir: true };
/** a memFs in this computer's path flavour: for syncdir calls that join the sync folder's paths
 *  with the host's path module (readDoc, writeDoc …), "/c/s" is "D:\\c\\s" on Windows */
const hostFs = (entries, o = {}) => memFs(entries, { win: process.platform === "win32", ...o });

// ======================= syncmerge: the three-way merge =======================

const F = (o) => new Map(Object.entries(o).map(([k, v]) => [M.keyOf([k]), v]));
const val = (flat, k) => flat.get(M.keyOf([k]));
const has = (flat, k) => flat.has(M.keyOf([k]));
const keys = (list) => list.map((k) => M.pathOf(k)[0]).sort();

test("merge: a change on one side is taken, on the other side published", () => {
  const r = M.merge3(F({ a: 1, b: 1, c: 1 }), F({ a: 2, b: 1, c: 1, n: 5 }), F({ a: 1, b: 3, c: 1, m: 6 }));
  assert.deepStrictEqual(r.conflicts, []);
  assert.deepStrictEqual(Object.fromEntries([...r.merged].map(([k, v]) => [M.pathOf(k)[0], v])), { a: 2, b: 3, c: 1, m: 6, n: 5 });
  assert.deepStrictEqual(keys(r.toLocal), ["b", "m"]);
  assert.deepStrictEqual(keys(r.toRemote), ["a", "n"]);
  assert.deepStrictEqual(r.merged, r.local);
  assert.deepStrictEqual(r.merged, r.base);
});
test("merge: a deletion on either side is a deletion (no tombstones)", () => {
  const r = M.merge3(F({ a: 1, b: 1 }), F({ b: 1 }), F({ a: 1 }));
  assert.strictEqual(r.merged.size, 0);
  assert.deepStrictEqual(keys(r.toLocal), ["b"]);
  assert.deepStrictEqual(keys(r.toRemote), ["a"]);
});
test("merge: the same change on both sides is no conflict; different ones are, and nothing moves", () => {
  const same = M.merge3(F({ a: 1 }), F({ a: { x: [1, 2] } }), F({ a: { x: [1, 2] } }));
  assert.deepStrictEqual([same.conflicts.length, same.toLocal.length, same.toRemote.length], [0, 0, 0]);
  const r = M.merge3(F({ a: 1, k: 0 }), F({ a: 2, k: 0 }), F({ a: 3, k: 0 }));
  assert.strictEqual(r.conflicts.length, 1);
  const c = r.conflicts[0];
  assert.deepStrictEqual([c.path, c.base, c.local, c.remote], [["a"], 1, 2, 3]);
  assert.deepStrictEqual([val(r.merged, "a"), val(r.local, "a"), val(r.base, "a")], [3, 2, 1]);
  assert.deepStrictEqual([r.toLocal, r.toRemote], [[], []]);
});
test("merge: a deletion against a change is a conflict, so is a different add without a base", () => {
  const r = M.merge3(F({ a: 1 }), F({}), F({ a: 2 }));
  assert.deepStrictEqual(r.conflicts.map((c) => [c.inLocal, c.inRemote]), [[false, true]]);
  assert.strictEqual(r.conflicts[0].sigs.local, M.ABSENT);
  const fresh = M.merge3(null, F({ a: 1, b: 7 }), F({ a: 2, b: 7, c: 9 }));
  assert.deepStrictEqual(fresh.conflicts.map((c) => c.path[0]), ["a"]);
  assert.deepStrictEqual(keys(fresh.toLocal), ["c"]);
});
test("merge: the user's choice settles a conflict only for the two values it was made on", () => {
  const base = F({ a: 1 }), local = F({ a: 2 }), remote = F({ a: 3 });
  const first = M.merge3(base, local, remote);
  const pick = (p) => new Map([[first.conflicts[0].key, { pick: p, ...first.conflicts[0].sigs }]]);
  const r = M.merge3(base, local, remote, { resolutions: pick("remote") });
  assert.deepStrictEqual([r.conflicts.length, val(r.local, "a"), keys(r.toLocal), keys(r.settled)], [0, 3, ["a"], ["a"]]);
  const l = M.merge3(base, local, remote, { resolutions: pick("local") });
  assert.deepStrictEqual([val(l.merged, "a"), keys(l.toRemote)], [2, ["a"]]);
  const stale = M.merge3(base, local, F({ a: 4 }), { resolutions: pick("remote") });
  assert.strictEqual(stale.conflicts.length, 1, "the remote changed again: ask again");
});
test("merge: records local can't speak for pass through untouched (unknown keys kept)", () => {
  const r = M.merge3(F({ a: 1, future: { x: 1 } }), F({ a: 2 }), F({ a: 1, future: { x: 2 } }), { foreign: (k, p) => p[0] === "future" });
  assert.deepStrictEqual([r.conflicts.length, val(r.merged, "future"), val(r.base, "future"), keys(r.toRemote), keys(r.toLocal)],
    [0, { x: 2 }, { x: 2 }, ["a"], []]);
  const lost = M.merge3(F({ future: 1 }), F({}), F({ future: 1 }));
  assert.ok(!lost.merged.size, "without the foreign rule it would be a deletion");
});
test("merge: a resolve hook settles a conflict by the data's own rule", () => {
  const r = M.merge3(F({ s: { at: 1 } }), F({ s: { at: 5 } }), F({ s: { at: 3 } }),
    { resolve: (p, c) => ({ value: c.local.at > c.remote.at ? c.local : c.remote }) });
  assert.deepStrictEqual([r.conflicts.length, val(r.merged, "s"), keys(r.toRemote), keys(r.settled)], [0, { at: 5 }, ["s"], ["s"]]);
});
test("merge: a document that doesn't exist yet takes everything from this computer", () => {
  const r = M.merge3(null, F({ a: 1, b: 2 }), null);
  assert.deepStrictEqual([keys(r.toRemote), r.toLocal, r.conflicts], [["a", "b"], [], []]);
});
test("flatten/unflatten: records where the rule says, keys of any text, __proto__ as an own key", () => {
  const data = { t: { "1": { pin: { file: "@a/b c/d.wav" }, rejected: { "@x/a\"b.mp3": true, "@x/c/d.mp3": true } } }, extra: { deep: { x: 1 } } };
  const flat = M.flatten(data, S.leafRule("tracks"));
  assert.deepStrictEqual([...flat.keys()].map(M.pathOf).sort(),
    [["extra"], ["t", "1", "pin"], ["t", "1", "rejected", "@x/a\"b.mp3"], ["t", "1", "rejected", "@x/c/d.mp3"]].sort());
  assert.deepStrictEqual(M.unflatten(flat), data);
  const evil = M.unflatten(new Map([[M.keyOf(["__proto__", "x"]), 1]]));
  assert.strictEqual(({}).x, undefined);
  assert.ok(Object.prototype.hasOwnProperty.call(evil, "__proto__"));
});
test("canonical: sorted keys, same data same bytes, undefined members left out", () => {
  assert.strictEqual(M.canonical({ b: 1, a: [{ d: 1, c: undefined, b: "x" }] }), '{"a":[{"b":"x","d":1}],"b":1}');
  assert.strictEqual(M.canonical({ x: 1, y: 2 }), M.canonical({ y: 2, x: 1 }));
});

// ======================= syncdir: envelopes, the manifest, the folder =======================

test("envelope: canonical bytes, self-identifying, cut-off and tampered files told apart", () => {
  const env = D.makeEnvelope(DOC.settings, { b: 1, a: 2 }, { rev: 3, writer: "w", now: new Date(0) });
  const text = D.envelopeText(env);
  assert.strictEqual(text, D.envelopeText(D.makeEnvelope(DOC.settings, { a: 2, b: 1 }, { rev: 3, writer: "w", now: new Date(0) })));
  assert.deepStrictEqual(D.parseEnvelope(text), { ok: true, env });
  assert.deepStrictEqual(D.parseEnvelope(text.slice(0, -12)), { ok: false, state: "partial", why: "json" });
  assert.deepStrictEqual(D.parseEnvelope(text.replace('"a":2', '"a":3')), { ok: false, state: "partial", why: "sha256" });
  const newer = JSON.parse(text); newer.format_version = 99;
  assert.deepStrictEqual(D.parseEnvelope(JSON.stringify(newer)), { ok: false, state: "newer", format_version: 99 });
  const other = JSON.parse(text); other.doc = "shared/../../etc";
  assert.strictEqual(D.parseEnvelope(JSON.stringify(other)).state, "foreign");
  assert.throws(() => D.makeEnvelope("shared/whatever", {}, { rev: 0, writer: "w" }));
});
test("doc names: only DJ HQ's documents, fixed ASCII file names", () => {
  assert.strictEqual(D.docKind("shared/playlists/0123456789abcdef"), "playlist");
  assert.strictEqual(D.docKind("shared/playlists/lib1"), null);
  assert.strictEqual(D.docKind("machines/" + U.newMachineUuid()), "machine");
  assert.strictEqual(D.docKind("machines/../x"), null);
  assert.strictEqual(D.docOfFile("shared/tracks.json"), "shared/tracks");
  assert.strictEqual(D.docOfFile("shared/tracks (1).json"), null);
});
test("manifest: who may read and write", () => {
  const m = D.newManifest({ machine: "m1", profileId: "11111111-2222-3333-4444-555555555555" });
  assert.strictEqual(D.manifestAccess(m), "ok");
  assert.strictEqual(D.manifestAccess({ ...m, min_writer: 2 }), "read_only");
  assert.strictEqual(D.manifestAccess({ ...m, min_reader: 2 }), "update_needed");
  assert.strictEqual(D.parseManifest(JSON.stringify({ ...m, format: "x" })).ok, false);
  assert.strictEqual(D.parseManifest("{").state, "partial");
});

test("folder: create, refuse a second profile, read the state", async () => {
  const parent = tmpDir("cloud"), sync = path.join(parent, D.SYNC_DIR_NAME);
  assert.strictEqual((await D.folderState(sync)).state, "no_folder");
  assert.strictEqual((await D.folderState(path.join(parent, "gone", D.SYNC_DIR_NAME))).state, "offline");
  const m = D.newManifest({ machine: "m1" });
  await D.createFolder(sync, m);
  for (const f of ["README.txt", "djhq-sync.json", "shared/playlists", "machines"]) assert.ok(fs.existsSync(path.join(sync, f)), f);
  await assert.rejects(D.createFolder(sync, D.newManifest({ machine: "m2" })), (e) => e.code === "sync_folder_has_profile");
  assert.strictEqual((await D.folderState(sync)).state, "ok");
  assert.strictEqual((await D.folderState(sync, { profileId: m.profile_id })).state, "ok");
  assert.strictEqual((await D.folderState(sync, { profileId: "99999999-2222-3333-4444-555555555555" })).state, "other_profile");
  await D.writeManifest(sync, { ...m, min_reader: 7 });
  assert.strictEqual((await D.folderState(sync)).state, "update_needed");
  fs.unlinkSync(path.join(sync, D.MANIFEST_FILE));
  assert.strictEqual((await D.folderState(sync)).state, "manifest_missing", "never set up again by itself");
  fs.writeFileSync(path.join(sync, "." + D.MANIFEST_FILE + ".icloud"), "stub");
  assert.strictEqual((await D.folderState(sync)).state, "not_downloaded");
});
test("documents: atomic write read back, then every way a file can be wrong", async () => {
  const sync = tmpDir("docs");
  await D.createFolder(sync, D.newManifest({ machine: "m1" }));
  const env = D.makeEnvelope(DOC.tracks, { t: { "1": { override: "have" } } }, { rev: 1, writer: "m1" });
  const w = await D.writeDoc(sync, env);
  assert.strictEqual(w.state, "ok");
  const file = path.join(sync, "shared", "tracks.json");
  assert.strictEqual(fs.readFileSync(file, "utf8"), D.envelopeText(env));
  assert.deepStrictEqual(fs.readdirSync(path.join(sync, "shared")).filter((n) => n.includes("tmp")), [], "no temp file left");
  assert.deepStrictEqual((await D.readDoc(sync, DOC.tracks)).env, env);
  assert.strictEqual((await D.readDoc(sync, DOC.files)).state, "missing");
  fs.writeFileSync(path.join(sync, "shared", ".files.json.icloud"), "");
  assert.deepStrictEqual(await D.readDoc(sync, DOC.files), { state: "not_downloaded", why: "stub" });
  fs.writeFileSync(file, D.envelopeText(env).slice(0, 40));
  assert.deepStrictEqual(await D.readDoc(sync, DOC.tracks), { state: "partial", why: "json" });
  fs.writeFileSync(file, D.envelopeText(D.makeEnvelope(DOC.settings, {}, { rev: 1, writer: "m1" })));
  assert.deepStrictEqual(await D.readDoc(sync, DOC.tracks), { state: "foreign", why: "doc", doc: DOC.settings });
});
test("documents: a read that never ends is 'not downloaded', a held file is renamed again", async () => {
  const f = hostFs({ "/c/s/shared/tracks.json": { content: "x", hang: true }, "/c/s/machines": dirE });
  const t0 = Date.now();
  assert.deepStrictEqual(await D.readDoc("/c/s", DOC.tracks, { fs: f, timeoutMs: 60 }), { state: "not_downloaded", why: "timeout" });
  assert.ok(Date.now() - t0 < 2000);
  f.failRename = 2;
  const env = D.makeEnvelope(DOC.settings, { a: 1 }, { rev: 1, writer: "m" });
  assert.strictEqual((await D.writeDoc("/c/s", env, { fs: f })).state, "ok");
  f.failRename = 9; f.failRenameCode = "ENOSPC";
  const bad = await D.writeDoc("/c/s", D.makeEnvelope(DOC.files, {}, { rev: 1, writer: "m" }), { fs: f });
  assert.deepStrictEqual([bad.state, bad.code], ["error", "ENOSPC"]);
  assert.ok(![...f.m.values()].some((e) => /\.tmp$/.test(e.name)), "the temp file of a failed write is removed");
});
test("folder listing: conflict copies found by content whatever their name, stubs, temps, strays", async () => {
  const sync = tmpDir("list");
  await D.createFolder(sync, D.newManifest({ machine: "m1" }));
  const s1 = D.makeEnvelope(DOC.settings, { a: 1 }, { rev: 1, writer: "m1" }), s2 = D.makeEnvelope(DOC.settings, { a: 2 }, { rev: 1, writer: "m2" });
  await D.writeDoc(sync, s1);
  const put = (rel, text) => fs.writeFileSync(path.join(sync, ...rel.split("/")), text);
  put("shared/settings (Jan's conflicted copy 2026-12-05).json", D.envelopeText(s2));
  put("shared/settings 2.json", D.envelopeText(s2));
  put("shared/tracks.json", D.envelopeText(s2));   // a client put another document at this name
  put("djhq-sync (1).json", fs.readFileSync(path.join(sync, D.MANIFEST_FILE), "utf8"));
  put("shared/.~settings.json.1-abcd.tmp", "half");
  put("shared/.files.json.icloud", "");
  put("notes.txt", "mine");
  put("shared/broken (1).json", '{"doc": "shared/settings", "data": ');
  const l = await D.listFolder(sync);
  assert.deepStrictEqual(l.docs.map((d) => d.doc), [DOC.settings]);
  assert.deepStrictEqual(l.copies.map((c) => [c.doc, c.file]).sort(), [
    [DOC.settings, "shared/settings (Jan's conflicted copy 2026-12-05).json"], [DOC.settings, "shared/settings 2.json"], [DOC.settings, "shared/tracks.json"]].sort());
  assert.deepStrictEqual(l.manifests.map((m) => m.file), ["djhq-sync (1).json"]);
  assert.deepStrictEqual(l.stubs, [{ file: "shared/.files.json.icloud", target: "shared/files.json" }]);
  assert.deepStrictEqual(l.temps.map((t) => t.file), ["shared/.~settings.json.1-abcd.tmp"]);
  assert.deepStrictEqual(l.unknown, ["notes.txt"]);
  assert.deepStrictEqual(l.unreadable.map((u) => u.file), ["shared/broken (1).json"]);
  // a merged copy goes out of the cloud folder into a local one
  const local = tmpDir("conflicts");
  const to = await D.moveOut(sync, "shared/settings 2.json", local);
  assert.ok(!fs.existsSync(path.join(sync, "shared", "settings 2.json")) && fs.readFileSync(to, "utf8") === D.envelopeText(s2));
  assert.strictEqual(await D.cleanTemps(sync, { now: Date.now() + 3600e3 }), 1);
});

test("availability: online-only files told from stat alone, nothing read", async () => {
  const f = memFs({
    "/c/a.mp3": { size: 5e6, blocks: 0 }, "/c/b.mp3": { size: 5e6, blocks: 9800 }, "/c/.c.mp3.icloud": "stub",
    "/c/d.mp3.nextcloud": "", "/c/e.mp3": { size: 100, blocks: 0 }, "/c/f.mp3": { size: 5e6, noBlocks: true },
    "/c/g.mp3": { size: 0 }, "/c/h.mp3": { size: 5e6, hangStat: true }, "/c/sub": dirE,
  });
  const av = (p, platform = "darwin") => D.fileAvailability(p, { fs: f, platform, timeoutMs: 50 });
  assert.deepStrictEqual(await Promise.all(["/c/a.mp3", "/c/b.mp3", "/c/c.mp3", "/c/d.mp3", "/c/e.mp3", "/c/f.mp3", "/c/g.mp3", "/c/h.mp3", "/c/none.mp3", "/c/sub"].map((p) => av(p))),
    ["online_only", "local", "online_only", "online_only", "local", "unknown", "local", "unknown", "missing", "unknown"]);
  assert.strictEqual(await av("/c/c.mp3", "linux"), "missing", "iCloud stubs are a Mac's");
  assert.ok(!f.calls.some((c) => c[0] === "readFile"), "a probe never reads (that would download the file)");
  const w = memFs({ "C:\\Users\\x\\OneDrive\\Music\\x.wav": { size: 5e7, blocks: 0 } }, { win: true });
  assert.strictEqual(await D.fileAvailability("C:\\Users\\x\\OneDrive\\Music\\x.wav", { fs: w, platform: "win32" }), "online_only");
});

// ======================= cloudroots =======================

const macFs = () => memFs({
  "/Users/jan/Library/CloudStorage/GoogleDrive-jan@example.com/Mój dysk/Music/Techno": dirE,
  "/Users/jan/Library/CloudStorage/GoogleDrive-jan@example.com/Dyski współdzielone": dirE,
  "/Users/jan/Library/CloudStorage/GoogleDrive-jan@example.com/.shortcut-targets-by-id": dirE,
  "/Users/jan/Library/CloudStorage/Dropbox": dirE,
  "/Users/jan/Library/CloudStorage/OneDrive-Personal": dirE,
  "/Users/jan/Library/CloudStorage/Box-Box": dirE,
  "/Users/jan/Library/CloudStorage/pCloud": dirE,
  "/Users/jan/Library/Mobile Documents/com~apple~CloudDocs": dirE,
  "/Users/jan/.dropbox/info.json": JSON.stringify({ personal: { path: "/Users/jan/Library/CloudStorage/Dropbox" } }),
});
const winFs = () => memFs({
  "C:\\Users\\jan\\AppData\\Roaming\\Dropbox\\info.json": JSON.stringify({ personal: { path: "C:\\Users\\jan\\Dropbox" }, business: { path: "D:\\Dropbox (Firma)" } }),
  "C:\\Users\\jan\\Dropbox": dirE, "D:\\Dropbox (Firma)": dirE,
  "C:\\Users\\jan\\OneDrive": dirE, "C:\\Users\\jan\\OneDrive - Firma": dirE,
  "C:\\Users\\jan\\iCloudDrive": dirE,
  "G:\\My Drive\\Music\\Techno": dirE, "G:\\Shared drives": dirE,
}, { win: true });
const winEnv = { USERPROFILE: "C:\\Users\\jan", APPDATA: "C:\\Users\\jan\\AppData\\Roaming", LOCALAPPDATA: "C:\\Users\\jan\\AppData\\Local",
                 OneDrive: "C:\\Users\\jan\\OneDrive", OneDriveCommercial: "C:\\Users\\jan\\OneDrive - Firma" };
const short = (list) => list.map((c) => c.provider + " " + c.path).sort();

test("cloudroots: macOS File Provider folders, Google's localized My Drive, iCloud, each once", async () => {
  const list = await C.candidates({ platform: "darwin", home: "/Users/jan", env: {}, fs: macFs() });
  assert.deepStrictEqual(short(list), [
    "box /Users/jan/Library/CloudStorage/Box-Box",
    "dropbox /Users/jan/Library/CloudStorage/Dropbox",
    "gdrive /Users/jan/Library/CloudStorage/GoogleDrive-jan@example.com/Mój dysk",
    "gdrive-shared /Users/jan/Library/CloudStorage/GoogleDrive-jan@example.com/Dyski współdzielone",
    "icloud /Users/jan/Library/Mobile Documents/com~apple~CloudDocs",
    "onedrive /Users/jan/Library/CloudStorage/OneDrive-Personal",
    "other /Users/jan/Library/CloudStorage/pCloud",
  ]);
  assert.strictEqual(list.find((c) => c.provider === "gdrive").account, "jan@example.com");
});
test("cloudroots: Windows Dropbox info.json, OneDrive variables, iCloud, Google Drive's drive letter", async () => {
  const list = await C.candidates({ platform: "win32", home: "C:\\Users\\jan", env: winEnv, fs: winFs() });
  assert.deepStrictEqual(short(list), [
    "dropbox C:\\Users\\jan\\Dropbox", "dropbox D:\\Dropbox (Firma)",
    "gdrive G:\\My Drive", "gdrive-shared G:\\Shared drives",
    "icloud C:\\Users\\jan\\iCloudDrive",
    "onedrive C:\\Users\\jan\\OneDrive", "onedrive C:\\Users\\jan\\OneDrive - Firma",
  ]);
});
test("cloudroots: a \"Google Drive\" folder: streaming into a folder (My Drive / Shared drives inside) or Backup and Sync's (My Drive itself)", async () => {
  const streamed = memFs({ "C:\\Users\\jan\\Google Drive\\My Drive\\Music": dirE, "C:\\Users\\jan\\Google Drive\\Shared drives\\Team": dirE }, { win: true });
  assert.deepStrictEqual(short(await C.candidates({ platform: "win32", home: "C:\\Users\\jan", env: {}, fs: streamed })),
    ["gdrive C:\\Users\\jan\\Google Drive\\My Drive", "gdrive-shared C:\\Users\\jan\\Google Drive\\Shared drives"]);
  const mirrored = memFs({ "C:\\Users\\jan\\My Drive\\Music": dirE }, { win: true });
  assert.deepStrictEqual(short(await C.candidates({ platform: "win32", home: "C:\\Users\\jan", env: {}, fs: mirrored })), ["gdrive C:\\Users\\jan\\My Drive"]);
  const backup = memFs({ "/Users/jan/Google Drive/Music": dirE });
  assert.deepStrictEqual(short(await C.candidates({ platform: "darwin", home: "/Users/jan", env: {}, fs: backup })), ["gdrive /Users/jan/Google Drive"]);
});
test("cloudroots: Windows drive letters one at a time; a letter that doesn't answer (a network drive gone) is skipped from then on, two per scan at most", async () => {
  C.forgetHungDrives();
  const wf = winFs();
  wf.put("E:\\", { dir: true, hangStat: true });
  wf.put("F:\\", { dir: true, hangStat: true });
  const statsOf = (p) => wf.calls.filter((c) => c[0] === "stat" && c[1].toUpperCase() === p).length;
  let open = 0, most = 0;
  const stat = wf.stat;
  wf.stat = (p) => { open++; most = Math.max(most, open); const r = stat.call(wf, p); r.then(() => open--, () => open--); return r; };
  const t0 = Date.now();
  const first = await C.candidates({ platform: "win32", home: "C:\\Users\\jan", env: winEnv, fs: wf, timeoutMs: 60 });
  assert.ok(Date.now() - t0 < 2000);
  assert.ok(!short(first).includes("gdrive G:\\My Drive"), "two letters hung: the rest waits for the next scan");
  const second = await C.candidates({ platform: "win32", home: "C:\\Users\\jan", env: winEnv, fs: wf, timeoutMs: 60 });
  assert.ok(short(second).includes("gdrive G:\\My Drive"), "the next scan skips them and finds Google Drive's letter");
  assert.deepStrictEqual([statsOf("E:\\"), statsOf("F:\\")], [1, 1], "each hung letter was asked once");
  assert.ok(most <= 3, "at most one drive letter (and its hung ones) at a time: " + most);
  C.forgetHungDrives();
});
test("cloudroots: DJHQ_CLOUD_ROOTS only when not packaged", async () => {
  const env = { DJHQ_CLOUD_ROOTS: JSON.stringify([{ provider: "gdrive", path: "/tmp/fake-drive" }]) };
  const at = { platform: "darwin", home: "/Users/jan", env, fs: macFs() };
  assert.deepStrictEqual(short(await C.candidates({ ...at, packaged: false })), ["gdrive /tmp/fake-drive"]);
  assert.strictEqual((await C.candidates(at)).length, 7, "a packaged app ignores it");
});
test("cloudroots: a music folder's cloud place proposes its path on another OS", async () => {
  const mac = await C.candidates({ platform: "darwin", home: "/Users/jan", env: {}, fs: macFs() });
  const ref = C.cloudRef("/Users/jan/Library/CloudStorage/GoogleDrive-jan@example.com/Mój dysk/Music/Techno", mac, "darwin");
  assert.deepStrictEqual(ref, { provider: "gdrive", rel: "Music/Techno" });
  const wf = winFs(), win = await C.candidates({ platform: "win32", home: "C:\\Users\\jan", env: winEnv, fs: wf });
  assert.deepStrictEqual((await C.proposeRootPath(ref, win, { fs: wf, platform: "win32" })).map((c) => c.path), ["G:\\My Drive\\Music\\Techno"]);
  assert.deepStrictEqual(await C.proposeRootPath({ provider: "gdrive", rel: "Music/Nope" }, win, { fs: wf, platform: "win32" }), []);
  assert.deepStrictEqual(await C.proposeRootPath({ provider: "gdrive", rel: "../Users" }, win, { fs: wf, platform: "win32" }), []);
  assert.deepStrictEqual(await C.proposeRootPath({ provider: "dropbox", rel: "Music/Techno" }, win, { fs: wf, platform: "win32" }), []);
  assert.deepStrictEqual(C.cloudRef("/Users/jan/Music", mac, "darwin"), null);
});
test("cloudroots: a name that starts with \"..\" is inside its folder, \"..\" itself is not (within)", () => {
  assert.strictEqual(C.within("C:\\Users\\jan\\My Drive\\..Intro.wav", "C:\\Users\\jan\\My Drive", "win32"), true);
  assert.strictEqual(C.within("/Users/jan/Dropbox/..Intro.wav", "/Users/jan/Dropbox", "darwin"), true);
  assert.strictEqual(C.within("/home/jan/Dropbox/.../x.mp3", "/home/jan/Dropbox", "linux"), true);
  assert.strictEqual(C.within("/home/jan/Dropbox/../Music", "/home/jan/Dropbox", "linux"), false);
  assert.strictEqual(C.within("C:\\Users\\jan\\My Drive\\..\\Music", "C:\\Users\\jan\\My Drive", "win32"), false);
  assert.strictEqual(C.within("/home/jan", "/home/jan/Dropbox", "linux"), false);
  assert.strictEqual(C.within("D:\\Music", "C:\\Users\\jan\\My Drive", "win32"), false);
});
test("cloudroots: where the sync folder may go (music in the cloud is fine, beside it)", () => {
  const cloud = [{ provider: "gdrive", label: "G", path: "/Users/jan/Drive" }];
  const o = { dataDir: "/Users/jan/Library/Application Support/DJ HQ", roots: ["/Users/jan/Drive/Music", "/Users/jan/Local Music"], cloud, platform: "darwin" };
  const code = (d, x = o) => { const r = C.checkSyncFolder(d, x); return r.ok ? "ok:" + r.warnings.join(",") : r.code; };
  assert.strictEqual(code("/Users/jan/Drive/DJ HQ Sync"), "ok:");
  assert.strictEqual(code("/Users/jan/Elsewhere/DJ HQ Sync"), "ok:not_cloud");
  assert.strictEqual(code("relative/DJ HQ Sync"), "sync_folder_none");
  assert.strictEqual(code("/"), "sync_folder_root");
  assert.strictEqual(code("/Users/jan/Drive/Music/DJ HQ Sync"), "sync_folder_in_collection");
  assert.strictEqual(code("/Users/jan/drive/music/Sets/DJ HQ Sync"), "sync_folder_in_collection", "case doesn't hide it on a Mac");
  assert.strictEqual(code("/Users/jan"), "sync_folder_data_dir");
  assert.strictEqual(code("/Users/jan/Library/Application Support/DJ HQ/sync"), "sync_folder_data_dir");
  assert.strictEqual(code("C:\\", { ...o, platform: "win32" }), "sync_folder_root");
  assert.strictEqual(code("/Users/jan/Drive/DJ HQ Sync", { ...o, dataDir: "/Users/jan/Drive/DJ HQ data" }), "ok:data_dir_in_cloud");
  assert.ok(C.dataDirInCloud("/Users/jan/Drive/x", cloud, "darwin") && !C.dataDirInCloud("/Users/jan/x", cloud, "darwin"));
});

// ======================= syncdocs: keys, shortcuts, the resolver =======================

const R1 = "a1a1a1a1a1a1a1a1", R2 = "b2b2b2b2b2b2b2b2", R3 = "c3c3c3c3c3c3c3c3";
const L1 = "1111111111111111", L2 = "2222222222222222", L3 = "3333333333333333";

test("path keys: Windows and POSIX, case, NFD in, NFC out, nothing climbs out", () => {
  const win = [{ uid: R1, path: "C:\\Users\\b\\Muzyka" }, { uid: R2, path: "C:\\Users\\b\\Muzyka\\Sets" }];
  assert.strictEqual(S.pathKey("C:\\Users\\b\\Muzyka\\House\\a.mp3", win, "win32"), `@${R1}/House/a.mp3`);
  assert.strictEqual(S.pathKey("c:\\users\\B\\muzyka\\House\\a.mp3", win, "win32"), `@${R1}/House/a.mp3`, "case on Windows");
  assert.strictEqual(S.pathKey("C:\\Users\\b\\Muzyka\\Sets\\x.wav", win, "win32"), `@${R2}/x.wav`, "the deepest root");
  assert.strictEqual(S.pathKey("C:\\Users\\b\\Muzyka", win, "win32"), `@${R1}`);
  assert.strictEqual(S.pathKey("D:\\x.mp3", win, "win32"), null);
  assert.strictEqual(S.keyPath(`@${R1}/House/a.mp3`, win, "win32"), "C:\\Users\\b\\Muzyka\\House\\a.mp3");
  const mac = [{ uid: R1, path: "/Users/a/Music" }];
  const nfd = "/Users/a/Music/Bjo\u0308rk/Jo\u0301ga.wav";
  assert.strictEqual(S.pathKey(nfd, mac, "darwin"), `@${R1}/Bj\u00f6rk/J\u00f3ga.wav`);
  assert.strictEqual(S.pathKey("/Users/a/Musicals/x.wav", mac, "darwin"), null, "a sibling with the same prefix");
  assert.strictEqual(S.pathKey("/Users/a/Music/a\\b.wav", mac, "linux"), null, "a name a key can't carry stays local");
  for (const bad of [`@${R1}/../x.mp3`, `@${R1}/a/../../x`, `@${R1}//x`, `@${R1}/./x`, `@${R1}/C:/x`, `@${R1}/a\\b`, "/etc/passwd", "@r1/x.mp3", `@${R1}/Bjo\u0308rk.wav`])
    assert.strictEqual(S.parsePathKey(bad), null, bad);
  // a Mac's or Linux's name that Windows can't give a file names no file there (a ":" would name a
  // stream of the file "Track", a trailing dot or space another file, CON the console)
  for (const name of ["Track: Remix.wav", "a?.wav", "x/Track. ", "Dots.", "CON.wav", "nul", "COM1.mp3", "a\u0001b.wav", "sub/x|y.wav", "q\"t.wav"])
    assert.strictEqual(S.keyPath(`@${R1}/${name}`, win, "win32"), null, JSON.stringify(name));
  assert.strictEqual(S.keyPath(`@${R1}/Track: Remix.wav`, mac, "darwin"), "/Users/a/Music/Track: Remix.wav", "a Mac has it");
  assert.strictEqual(S.keyPath(`@${R1}/Console.wav`, win, "win32"), "C:\\Users\\b\\Muzyka\\Console.wav", "not a device name");
  assert.strictEqual(S.keyPath(`@${R1}/.hidden/a.b.wav`, win, "win32"), "C:\\Users\\b\\Muzyka\\.hidden\\a.b.wav");
  assert.strictEqual(S.keyPath(`@${R1}`, win, "win32"), "C:\\Users\\b\\Muzyka");
});
test("shortcuts: the documents carry src/shortcuts.ts's format 2 (Mod), never a key of another shape", () => {
  // the engine reuses src/shortcuts.ts: Mod is the primary modifier of the computer that pressed the key
  assert.strictEqual(S.neutralCombo("Alt+Shift+Meta+KeyL", "darwin"), "Mod+Alt+Shift+KeyL");
  assert.strictEqual(S.neutralCombo("Ctrl+Alt+KeyL", "win32"), "Mod+Alt+KeyL");
  assert.strictEqual(S.neutralCombo("Ctrl+Meta+KeyP", "darwin"), "Mod+Ctrl+KeyP", "a Mac's Control as a key of its own");
  assert.strictEqual(S.neutralCombo("Ctrl+Meta+KeyP", "win32"), "Mod+Meta+KeyP", "the Windows key");
  assert.strictEqual(S.neutralCombo("Ctrl+Alt", "linux"), "Mod+Alt", "a delete modifier");
  assert.strictEqual(S.KEYS_V, "$v");
  assert.strictEqual(S.KEYS_FORMAT, 2);
  for (const ok of ["Mod+KeyL", "Mod+Ctrl+KeyP", "Alt", "Mod+Alt", "Digit1"]) assert.ok(S.sharedKeyOk(ok), ok);
  for (const bad of ["<img src=x>", "Mod+Mod+KeyL", "", "Hyper+KeyL", 7, null, "Mod+" + "K".repeat(90)]) assert.ok(!S.sharedKeyOk(bad), String(bad));
});

const listOf = (files) => (r) => files[r.uid] || [];
test("resolver: the ladder in its own folder, then by name everywhere, hints, dormant reasons", () => {
  const roots = [{ uid: R1, path: "C:\\M" }, { uid: R2, path: "D:\\Other" }];
  const files = { [R1]: ["Artist - Track.wav", "other song.mp3", "Conv.aiff", "Tw/In.mp3", "Tw2/In.mp3"], [R2]: ["x/Same.mp3", "y/Same.mp3", "z/Solo.mp3"] };
  const info = { "D:\\Other\\x\\Same.mp3": { size: 2000, dur: 120 }, "D:\\Other\\y\\Same.mp3": { size: 1000, dur: 100 } };
  const hints = { [`@${R1}/Dup/Same.mp3`]: { size: 1000, dur: 100 }, [`@${R1}/Dup2/Same.mp3`]: { size: 2222, dur: 120.4 } };
  const r = S.resolveKeys([`@${R1}/Techno/Artist - Track.wav`, `@${R1}/House/Other Song.mp3`, `@${R1}/Conv.wav`, `@${R1}/Dup/Same.mp3`,
    `@${R1}/Dup2/Same.mp3`, `@${R3}/Solo.mp3`, `@${R3}/Gone.mp3`, `@${R1}/Gone.mp3`, `@${R1}/In.mp3`],
  { platform: "win32", roots, list: listOf(files), info: (p) => info[p] || null, hints: (k) => hints[k] });
  const got = Object.fromEntries([...r].map(([k, v]) => [k.slice(18), "path" in v ? v.how + " " + v.path : v.dormant + (v.candidates ? " " + v.candidates.length : "")]));
  assert.deepStrictEqual(got, {
    "Techno/Artist - Track.wav": "base C:\\M\\Artist - Track.wav",
    "House/Other Song.mp3": "base C:\\M\\other song.mp3",
    "Conv.wav": "stem C:\\M\\Conv.aiff",
    "Dup/Same.mp3": "hint D:\\Other\\y\\Same.mp3",
    "Dup2/Same.mp3": "hint D:\\Other\\x\\Same.mp3",
    "Solo.mp3": "search D:\\Other\\z\\Solo.mp3",
    "Gone.mp3": "unmapped",
    "In.mp3": "ambiguous 2",
  });
  assert.strictEqual(r.get(`@${R1}/Gone.mp3`).dormant, "missing");
});
test("resolver: the one file of that name elsewhere is taken only when the key's hint agrees (or there is none); one it contradicts or can't be checked against is the user's choice", () => {
  const roots = [{ uid: R2, path: "/other" }];
  const files = { [R2]: ["x/Intro.wav", "y/Outro.wav", "z/Edit.wav", "w/Plain.wav", "v/Unknown.wav"] };
  const info = { "/other/x/Intro.wav": { size: 9000, dur: 61 }, "/other/y/Outro.wav": { size: 5000, dur: 200 }, "/other/z/Edit.wav": { size: 7777, dur: 30.4 } };
  const hints = { [`@${R1}/Intro.wav`]: { size: 1234, dur: 300 },   // another file of the same name
                  [`@${R1}/Outro.wav`]: { size: 5000, dur: 200 },   // the same file
                  [`@${R1}/Edit.wav`]: { size: 8000, dur: 30 },     // tagged on one computer: the length agrees
                  [`@${R1}/Unknown.wav`]: { size: 4000, dur: 90 } }; // not probed here yet
  const r = S.resolveKeys([`@${R1}/Intro.wav`, `@${R1}/Outro.wav`, `@${R1}/Edit.wav`, `@${R1}/Plain.wav`, `@${R1}/Unknown.wav`],
    { platform: "linux", roots, list: listOf(files), info: (p) => info[p] || null, hints: (k) => hints[k] });
  const got = Object.fromEntries([...r].map(([k, v]) => [k.slice(18), "path" in v ? v.how + " " + v.path : v.dormant + " " + (v.candidates || []).join(",")]));
  assert.deepStrictEqual(got, {
    "Intro.wav": "ambiguous /other/x/Intro.wav",
    "Outro.wav": "hint /other/y/Outro.wav",
    "Edit.wav": "hint /other/z/Edit.wav",
    "Plain.wav": "search /other/w/Plain.wav",
    "Unknown.wav": "ambiguous /other/v/Unknown.wav",
  });
  // in its own folder too: a file found by its name in another subfolder needs the hint to agree; the same place doesn't
  const own = [{ uid: R1, path: "/mine" }];
  const ownFiles = { [R1]: ["sub/Intro.wav", "Outro.wav", "deep/Edit.wav"] };
  const ownInfo = { "/mine/sub/Intro.wav": { size: 9000, dur: 61 }, "/mine/Outro.wav": { size: 1, dur: 1 }, "/mine/deep/Edit.wav": { size: 7777, dur: 30.4 } };
  const r2 = S.resolveKeys([`@${R1}/Intro.wav`, `@${R1}/Outro.wav`, `@${R1}/Edit.wav`],
    { platform: "linux", roots: own, list: listOf(ownFiles), info: (p) => ownInfo[p] || null, hints: (k) => hints[k] });
  const got2 = Object.fromEntries([...r2].map(([k, v]) => [k.slice(18), "path" in v ? v.how + " " + v.path : v.dormant + " " + (v.candidates || []).join(",")]));
  assert.deepStrictEqual(got2, {
    "Intro.wav": "ambiguous /mine/sub/Intro.wav",   // a name unique in the folder, but another file
    "Outro.wav": "exact /mine/Outro.wav",            // the same place: the same file, whatever its size now
    "Edit.wav": "base /mine/deep/Edit.wav",          // its length agrees
  });
});
test("resolver: an alias first; two keys after one file get neither", () => {
  const roots = [{ uid: R1, path: "/m" }];
  const al = new S.Aliases("linux");
  al.set(`@${R1}/old/A.mp3`, "/m/new/A.mp3");
  const r = S.resolveKeys([`@${R1}/old/A.mp3`, `@${R2}/B.mp3`, `@${R3}/B.mp3`], { platform: "linux", roots, list: () => ["new/A.mp3", "A.mp3", "B.mp3"], aliases: al });
  assert.deepStrictEqual(r.get(`@${R1}/old/A.mp3`), { path: "/m/new/A.mp3", how: "alias" });
  assert.strictEqual(r.get(`@${R2}/B.mp3`).dormant, "ambiguous");
  assert.strictEqual(r.get(`@${R3}/B.mp3`).dormant, "ambiguous");
  assert.deepStrictEqual(S.Aliases.from(al.toJSON(), "linux").toJSON(), al.toJSON());
  assert.strictEqual(S.Aliases.from({ "nope": "/x", [`@${R1}/x`]: "relative" }, "linux").size, 0);
});
test("sticky positions: kept while the order agrees, new ones in between, else renumbered", () => {
  const base = new Map([["a", 0], ["b", 1], ["c", 2]]);
  assert.deepStrictEqual([...S.stickyPos(["a", "b", "c"], base)], [["a", 0], ["b", 1], ["c", 2]]);
  assert.deepStrictEqual([...S.stickyPos(["a", "n", "b", "c", "m"], base)], [["a", 0], ["n", 0.5], ["b", 1], ["c", 2], ["m", 3]]);
  assert.deepStrictEqual([...S.stickyPos(["c", "a"], base)], [["c", 0], ["a", 1]]);
});
test("private links: counted, left out, put back from this computer", () => {
  const st = core.withDefaults({ libraries: [{ id: "lib1", uid: L1, dir: "", url: "https://soundcloud.com/dj/sets/p/s-AbC12", playlist: null }],
    sc_card: { "5": { url: "https://soundcloud.com/x/y?secret_token=s-QQ", title: "t", at: 1 } } });
  assert.strictEqual(S.hasPrivateLinks(st), 2);
  assert.strictEqual(S.keepSecrets("https://soundcloud.com/dj/sets/p", "https://soundcloud.com/dj/sets/p/s-AbC12"), "https://soundcloud.com/dj/sets/p/s-AbC12");
  assert.strictEqual(S.keepSecrets("https://soundcloud.com/dj/sets/q", "https://soundcloud.com/dj/sets/p/s-AbC12"), "https://soundcloud.com/dj/sets/q");
  const tracks = S.keepSecrets([{ id: 2, url: "https://soundcloud.com/u/t2" }, { id: 1, url: "https://soundcloud.com/u/t1" }],
    [{ id: 1, url: "https://soundcloud.com/u/t1/s-Z9" }, { id: 2, url: "https://soundcloud.com/u/t2" }]);
  assert.deepStrictEqual(tracks.map((t) => t.url), ["https://soundcloud.com/u/t2", "https://soundcloud.com/u/t1/s-Z9"]);
});
test("playlist links: only SoundCloud's travel (https); a document naming another site or a local address is refused", () => {
  const bad = (data) => assert.throws(() => S.validateDoc(D.playlistDoc(L1), data), (e) => e.code === "sync_invalid", JSON.stringify(data));
  for (const url of ["https://evil.example/sets/x", "http://192.168.1.1/admin", "http://soundcloud.com/a/sets/b", "https://soundcloud.com.evil.example/x",
                     "https://evilsoundcloud.com/x", "https://soundcloud.com@evil.example/x", "file:///etc/passwd", "ftp://soundcloud.com/x"]) bad({ url });
  bad({ snapshot: { at: 1, playlist: { title: "t", url: "http://127.0.0.1:8765/api/x", tracks: [] } } });
  for (const url of ["", "https://soundcloud.com/dj/sets/p", "https://on.soundcloud.com/AbCd", "https://m.soundcloud.com/dj/likes"]) S.validateDoc(D.playlistDoc(L1), { url });
  // what this computer writes: SoundCloud's links made https, any other link left out
  const ctx = { platform: "linux", roots: [], aliases: new S.Aliases("linux"), includePrivateLinks: true, info: () => null };
  const lib = (id, uid, url, plUrl) => ({ id, uid, dir: "", url, playlist: { title: "t", url: plUrl, tracks: [] } });
  const st = core.withDefaults({ libraries: [lib("lib1", L1, "http://soundcloud.com/dj/sets/p", "soundcloud.com/dj/sets/p"), lib("lib2", L2, "https://example.com/list", "http://10.0.0.2/x")] });
  const enc = S.encodeAll(st, {}, ctx);
  const one = enc.docs.get(D.playlistDoc(L1)), two = enc.docs.get(D.playlistDoc(L2));
  assert.deepStrictEqual([one.url, one.snapshot.playlist.url, two.url, two.snapshot.playlist.url], ["https://soundcloud.com/dj/sets/p", "https://soundcloud.com/dj/sets/p", "", ""]);
  S.validateDoc(D.playlistDoc(L1), one);
  S.validateDoc(D.playlistDoc(L2), two);
});
test("hostile documents are refused; a newer DJ HQ's unknown keys are not", () => {
  const bad = (doc, data, what) => assert.throws(() => S.validateDoc(doc, data),
    (e) => e.code === "sync_invalid" && (!what || String(e.vars.what).includes(what)) || assert.fail(e.code + " " + JSON.stringify(e.vars)), JSON.stringify(data).slice(0, 80));
  const k = `@${R1}/x.mp3`;
  bad(DOC.tracks, { t: { abc: {} } }, "t.abc");
  bad(DOC.tracks, { t: { "1": { pin: { file: `@${R1}/../x.mp3` } } } }, "pin");
  bad(DOC.tracks, { t: { "1": { pin: { file: "/etc/passwd" } } } }, "pin");
  bad(DOC.tracks, { t: { "1": { pin: { file: "C:\\Windows\\x.mp3" } } } }, "pin");
  bad(DOC.tracks, { t: { "1": { rejected: { [`@${R1}/a/../../b.mp3`]: true } } } }, "rejected");
  bad(DOC.tracks, { t: { "1": { sc_card: { url: "javascript:alert(1)", title: "", at: 1 } } } }, "sc_card");
  bad(DOC.tracks, { t: { "1": { dl_dead: { urls: ["https://x.example/a' onclick='b"], at: 1 } } } }, "dl_dead");
  bad(DOC.files, { f: { "x.mp3": { no_sc: { at: 1 } } } }, "f.x.mp3");
  bad(DOC.files, { f: { [k]: { found: { id: 1, url: "https://evil.example/t", title: "", user: "", dur: 1 } } } }, "found");
  bad(DOC.files, { f: { [k]: { cues: [{ kind: "hot", slot: 9, ms: 1 }] } } }, "cues");
  bad(DOC.files, { f: { [k]: { grid: { bpm: 9000, ms: 1 } } } }, "grid");
  bad(S.isMachineId ? D.playlistDoc(L1) : "", { url: "https://soundcloud.com/x' onclick='y" }, "url");
  bad(D.playlistDoc(L1), { snapshot: { at: 1, playlist: { title: "t", url: "https://soundcloud.com/x", tracks: [
    { id: 1, title: "t", user: "u", dur: 1, url: "javascript:alert(1)", art: "" }] } } }, "tracks[0]");
  bad(DOC.collection, { move_target: "/Users/a" }, "move_target");
  bad(DOC.collection, { roots: { r1: { label: "x" } } }, "roots.r1");
  bad(DOC.settings, JSON.parse('{"settings": {"__proto__": {"polluted": true}}}'), "__proto__");
  bad(D.machineDoc(U.newMachineUuid()), { name: "x", platform: "darwin", roots: { [R1]: { path: "/x", cloud: { provider: "gdrive", rel: "../../etc" } } } }, "cloud");
  bad("shared/evil", {}, "doc");
  assert.strictEqual(({}).polluted, undefined);
  S.validateDoc(DOC.settings, { settings: { auto_move: true, a_newer_setting: { x: [1] } }, a_newer_block: { y: 2 } });
  S.validateDoc(DOC.tracks, { t: { "1": { override: "have", a_newer_mark: "z" } } });
});

// ======================= syncdocs: two computers =======================

/** a playlist as the state holds it (track ids are text); plDoc: as a document of the shared folder has it (SoundCloud ids are numbers) */
const pl = (title, ids) => ({ title, url: "https://soundcloud.com/dj/sets/" + title, tracks: ids.map((id) => (
  { id: String(id), title: "T" + id, user: "U", pub_artist: null, dur: 200, url: "https://soundcloud.com/u/t" + id, art: "" })) });
const plDoc = (title, ids) => ({ ...pl(title, ids), tracks: pl(title, ids).tracks.map((t) => ({ ...t, id: Number(t.id) })) });
/** a computer: its state, preferences, file listings, file facts, folders, and its sync memory */
function machine(name, platform, o) {
  const st = core.withDefaults(clone(o.state || {}));
  st.collection = { ...(st.collection || {}), roots: o.roots.map((r, i) => ({ id: "r" + (i + 1), uid: r.uid, path: r.path, ...(r.subfolders ? { subfolders: true } : {}) })) };
  return { name, platform, st, prefs: clone(o.prefs || {}), files: o.files || {}, info: o.info || {}, dirs: new Set(o.dirs || []),
           aliases: new S.Aliases(platform), bases: new Map(), carry: new Map(), includePrivateLinks: !!o.includePrivateLinks };
}
const ctxOf = (m) => ({ platform: m.platform, roots: S.localRoots(m.st), aliases: m.aliases, includePrivateLinks: m.includePrivateLinks, info: (p) => m.info[p] || null });
/** One sync of every document of a computer against `folder` (doc id -> data), as the orchestrator will do it. */
function syncRound(m, folder, o = {}) {
  const out = { conflicts: [], published: [], refused: [], applied: [] };
  for (const [doc, data] of folder) S.validateDoc(doc, data);
  const ctx0 = ctxOf(m);
  const moved = o.moves ? S.movedAway(o.moves) : null;
  const keys = S.keysIn([[DOC.tracks, folder.get(DOC.tracks) || {}], [DOC.files, folder.get(DOC.files) || {}]]);
  for (const [from, to] of moved || []) { keys.add(from); keys.add(to); }   // as the orchestrator: the journal's keys too
  const resolved = S.resolveKeys(keys,
    { platform: m.platform, roots: ctx0.roots, list: (r) => m.files[r.uid] || [], hints: S.hintsOf(folder.get(DOC.files)), info: ctx0.info, aliases: m.aliases });
  const isDir = (p) => m.dirs.has(p), playlistData = (u) => folder.get(D.playlistDoc(u)) || null;
  const same = S.joinSame(m.st, { base: m.bases.get(DOC.collection) || null, remote: folder.has(DOC.collection) ? clone(folder.get(DOC.collection)) : null,
    env: { ...ctx0, resolved, isDir, playlistData } });
  out.same = same;
  const added = new Set();   // the uids the index brought in this round
  const step = (doc) => {
    const ctx = { ...ctxOf(m), ...(moved ? { moved: (k) => moved.get(k) ?? null } : {}) };
    const bases = new Map(m.bases);
    for (const u of [...same.adopted, ...added]) { const d = D.playlistDoc(u); if (!bases.has(d) && folder.has(d)) bases.set(d, folder.get(d)); }
    const enc = S.encodeAll(m.st, m.prefs, ctx, bases);
    const remote = folder.has(doc) ? clone(folder.get(doc)) : null;
    const env = { ...ctx, resolved, origins: enc.origins, isDir, playlistData };
    const isNew = D.docKind(doc) === "playlist" && added.has(doc.slice(doc.lastIndexOf("/") + 1));
    const r = S.reconcileDoc({ doc, st: m.st, prefs: m.prefs, base: m.bases.get(doc) || (isNew ? clone(remote) : null), local: clone(enc.docs.get(doc) || {}), remote,
      carry: m.carry.get(doc), resolutions: o.resolutions?.[doc], env, same });
    for (const id of r.apply.libraries.added) added.add(m.st.libraries.find((l) => l.id === id).uid);
    if (r.apply.prefs) for (const [k, v] of Object.entries(r.apply.prefs)) if (v === undefined) delete m.prefs[k]; else m.prefs[k] = v;
    if (r.publish) { S.validateDoc(doc, r.publish); folder.set(doc, clone(r.publish)); out.published.push(doc); }
    m.bases.set(doc, clone(r.base)); m.carry.set(doc, r.carry);
    out.conflicts.push(...r.conflicts.map((c) => ({ doc, ...c })));
    out.refused.push(...r.apply.refused.map((k) => doc + " " + k));
    out.applied.push(...r.apply.applied.map((k) => doc + " " + k));
  };
  step(DOC.settings); step(DOC.collection);
  for (const l of m.st.libraries) if (U.isUid(l.uid) && syncsLibrary(l)) step(D.playlistDoc(l.uid));   // (as the orchestrator: a YouTube playlist has no document)
  step(DOC.tracks); step(DOC.files);
  return out;
}
/** the user's choice for every conflict of a round */
const choose = (conflicts, pick) => {
  const out = {};
  for (const c of conflicts) (out[c.doc] || (out[c.doc] = new Map())).set(c.key, { pick, ...c.sigs });
  return out;
};

const A0 = () => machine("A", "darwin", {
  roots: [{ uid: R1, path: "/Users/a/Music", subfolders: true }, { uid: R3, path: "/Users/a/Sets" }],
  files: { [R1]: ["Techno/Artist - Track.wav", "House/Other Song.mp3", "Dup/Same.mp3", "Dup2/Same.mp3"], [R3]: ["Set1.wav"] },
  info: { "/Users/a/Music/Dup/Same.mp3": { size: 1000, dur: 100 }, "/Users/a/Music/Dup2/Same.mp3": { size: 2000, dur: 120 },
          "/Users/a/Music/Techno/Artist - Track.wav": { size: 5e7, dur: 300 } },
  dirs: ["/Users/a/Music/Techno"],
  state: {
    libraries: [{ id: "lib1", uid: L1, dir: "", url: "https://soundcloud.com/dj/sets/one", playlist: pl("one", [1, 2]), snap_at: 1000, seen_mark: 500 },
                { id: "lib2", uid: L2, dir: "", url: "https://soundcloud.com/dj/sets/two/s-Secret1", playlist: pl("two", [3]), snap_at: 1000 }],
    active: "lib1",
    assigned: { "1": "/Users/a/Music/Techno/Artist - Track.wav", "2": "", "4": "/Users/a/Elsewhere/x.mp3" },
    by_hand: { "1": true },
    rejected: { "3": ["/Users/a/Music/House/Other Song.mp3"] },
    found: { "x:/Users/a/Music/Dup/Same.mp3": { id: 11, url: "https://soundcloud.com/u/t11", title: "Same A", user: "U", dur: 100 },
             "x:/Users/a/Music/Dup2/Same.mp3": { id: 12, url: "https://soundcloud.com/u/t12", title: "Same B", user: "U", dur: 120 } },
    cues: { "/Users/a/Music/House/Other Song.mp3": [{ kind: "hot", slot: 0, ms: 1000, out: null, comment: "" }],
            "/Users/a/Sets/Set1.wav": [{ kind: "memory", ms: 500, out: null, comment: "intro" }] },
    grids: { "/Users/a/Music/Techno/Artist - Track.wav": { bpm: 128, ms: 12.5 } },
    overrides: { "2": "have" },
    acquired: { "lib1:1": 123 },
    dl_origin: { "/Users/a/Music/Techno/Artist - Track.wav": { track: 1, url: "https://x.example/dl", at: 1 } },
    history: { "t:1": [{ at: 1, kind: "pin" }] },
    settings: { auto_move: true, key_format: "camelot", cue_colors: ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff", "#00ffff", "#ffffff", "#000000"],
                rekordbox: { on: true }, do_all: { on: true, pn_app: "/Applications/PN.app" }, cue_autosave: true, cue_suggest: true },
    device: "cdj-3000",
    collection: { move_target: "/Users/a/Music/Techno" },
    inbox_dir: "/Users/a/Downloads/dj",
  },
  prefs: { theme: "dark", lang: "pl", keys: { "cue.loop": "Meta+KeyL" }, newsSeen: "3.7.6", setupDone: true },
});
const B0 = () => machine("B", "win32", {
  roots: [{ uid: R1, path: "C:\\Users\\b\\Muzyka" }, { uid: R2, path: "D:\\Other" }],
  files: { [R1]: ["Artist - Track.wav", "other song.mp3"], [R2]: ["x/Same.mp3", "y/Same.mp3"] },
  info: { "D:\\Other\\x\\Same.mp3": { size: 2000, dur: 120 }, "D:\\Other\\y\\Same.mp3": { size: 1000, dur: 100 },
          "C:\\Users\\b\\Muzyka\\Artist - Track.wav": { size: 5e7, dur: 300 } },   // scanned here: its hint can be checked
  state: { libraries: [], settings: { rekordbox: { on: false } } },
  prefs: { lang: "en", newsSeen: "3.7.0" },
});

test("codec: the first computer's documents hold what is shared and nothing of this computer", () => {
  const A = A0(), folder = new Map();
  const r = syncRound(A, folder);
  assert.deepStrictEqual(r.conflicts, []);
  assert.deepStrictEqual(r.published.sort(), [DOC.collection, DOC.files, D.playlistDoc(L1), D.playlistDoc(L2), DOC.settings, DOC.tracks].sort());
  const s = folder.get(DOC.settings);
  assert.deepStrictEqual(Object.keys(s.settings).sort(), ["auto_move", "cue_colors", "key_format"]);
  assert.deepStrictEqual(s.prefs, { theme: "dark", lang: "pl", keys: { "$v": 2, "cue.loop": "Mod+KeyL" } });
  assert.strictEqual(s.device, "cdj-3000");
  const c = folder.get(DOC.collection);
  assert.deepStrictEqual(c, { roots: { [R1]: { label: "Music" }, [R3]: { label: "Sets" } }, playlists: { [L1]: { pos: 0 }, [L2]: { pos: 1 } }, move_target: `@${R1}/Techno` });
  assert.strictEqual(folder.get(D.playlistDoc(L2)).url, "https://soundcloud.com/dj/sets/two", "the secret stays here without the user's yes");
  const t = folder.get(DOC.tracks).t;
  assert.deepStrictEqual(t["1"].pin, { file: `@${R1}/Techno/Artist - Track.wav`, by_hand: true });
  assert.deepStrictEqual([t["2"].pin, t["2"].override, t["3"].rejected], [{ file: "" }, "have", { [`@${R1}/House/Other Song.mp3`]: true }]);
  assert.ok(!t["4"], "a pin outside the collection stays on this computer");
  const f = folder.get(DOC.files).f;
  assert.deepStrictEqual(f[`@${R1}/Dup/Same.mp3`].hint, { size: 1000, dur: 100 });
  assert.deepStrictEqual(f[`@${R3}/Set1.wav`].cues[0].comment, "intro");
  const all = JSON.stringify([...folder.values()]);
  for (const local of ["/Users/a", "rekordbox", "do_all", "newsSeen", "setupDone", "cue_autosave", "cue_suggest", "dl_origin", "history", "lib1:1", "Downloads"])
    assert.ok(!all.includes(local), local + " must not be in the documents");
  const again = syncRound(A, folder);
  assert.deepStrictEqual([again.published, again.conflicts], [[], []], "nothing changed: nothing written");
});

test("codec: cue templates, the active one and a playlist's own travel with the settings; a bad one is not applied", () => {
  const rule = { id: "a", place: { at: "phrase", phrase: "chorus", nth: 1 }, bars: 2, loop: 8, hot: 3, memory: true, auto: false, color: "#28d24a", name: "Drop" };
  const tpl = { id: "mine", name: "Mine", rules: [rule] };
  const A = A0(), folder = new Map();
  Object.assign(A.st.settings, { cue_templates: [tpl], cue_template: "mine", cue_template_libs: { [L1]: "default" } });
  syncRound(A, folder);
  const s = folder.get(DOC.settings).settings;
  assert.deepStrictEqual([s.cue_templates, s.cue_template, s.cue_template_libs], [[tpl], "mine", { [L1]: "default" }]);
  const B = B0(), first = syncRound(B, folder);
  syncRound(B, folder, { resolutions: choose(first.conflicts, "remote") });
  assert.deepStrictEqual([B.st.settings.cue_templates, B.st.settings.cue_template, B.st.settings.cue_template_libs], [[tpl], "mine", { [L1]: "default" }]);
  // a template this DJ HQ can't use (a rule with no pad and no memory cue) is left out
  const doc = folder.get(DOC.settings);
  doc.settings.cue_templates = [{ ...tpl, rules: [{ ...rule, hot: null, memory: false }] }];
  folder.set(DOC.settings, doc);
  syncRound(B, folder);
  assert.deepStrictEqual(B.st.settings.cue_templates, [tpl], "the bad list was not applied");
});

/** A and B joined: A first, then B with the folder's values for every first-sync difference */
function joined() {
  const A = A0(), B = B0(), folder = new Map();
  syncRound(A, folder);
  const first = syncRound(B, folder);
  const second = syncRound(B, folder, { resolutions: choose(first.conflicts, "remote") });
  return { A, B, folder, first, second };
}
test("codec: a second computer with another layout gets every mark on its own files", () => {
  const { B, folder, first, second } = joined();
  assert.deepStrictEqual(first.conflicts.map((c) => c.doc + " " + c.path.join(".")).sort(),
    [`${DOC.settings} device`, `${DOC.settings} prefs.lang`], "only real differences ask");
  assert.deepStrictEqual(second.conflicts, []);
  const st = B.st;
  assert.deepStrictEqual(st.libraries.map((l) => [l.uid, l.playlist.title]), [[L1, "one"], [L2, "two"]]);
  assert.strictEqual(st.libraries[1].url, "https://soundcloud.com/dj/sets/two");
  assert.deepStrictEqual([st.device, B.prefs.lang, B.prefs.theme, B.prefs.keys["cue.loop"], B.prefs.newsSeen], ["cdj-3000", "pl", "dark", "Mod+KeyL", "3.7.0"]);
  assert.deepStrictEqual([st.settings.auto_move, st.settings.key_format, st.settings.rekordbox], [true, "camelot", { on: false }]);
  assert.strictEqual(st.assigned["1"], "C:\\Users\\b\\Muzyka\\Artist - Track.wav");
  assert.deepStrictEqual([st.by_hand["1"], st.assigned["2"], st.overrides["2"]], [true, "", "have"]);
  assert.deepStrictEqual(st.rejected["3"], ["C:\\Users\\b\\Muzyka\\other song.mp3"]);
  assert.strictEqual(st.found["x:D:\\Other\\y\\Same.mp3"].id, "11", "the hint told the two Same.mp3 apart");
  assert.strictEqual(st.found["x:D:\\Other\\x\\Same.mp3"].id, "12");
  assert.strictEqual(st.cues["C:\\Users\\b\\Muzyka\\other song.mp3"][0].kind, "hot");
  assert.deepStrictEqual(st.grids["C:\\Users\\b\\Muzyka\\Artist - Track.wav"], { bpm: 128, ms: 12.5 });
  assert.ok(!Object.keys(st.cues).some((p) => p.includes("Set1")), "a folder not here: nothing applied");
  assert.strictEqual(st.collection.move_target, undefined, "a move target that isn't a folder here stays unset");
  assert.ok(B.aliases.size >= 4, "found under other names: remembered");
  assert.deepStrictEqual(folder.get(DOC.collection).roots, { [R1]: { label: "Music" }, [R2]: { label: "Other" }, [R3]: { label: "Sets" } });
  const third = syncRound(B, folder);
  assert.deepStrictEqual([third.published, third.conflicts], [[], []], "B is stable: its keys are A's keys");
  assert.ok(folder.get(DOC.files).f[`@${R3}/Set1.wav`].cues, "A's marks on a folder B hasn't got survive B");
});
test("codec: one change on one computer reaches the other; a conflict waits for the user", () => {
  const { A, B, folder } = joined();
  syncRound(A, folder);
  A.st.settings.key_format = "openkey";
  B.st.settings.key_format = "musical";
  A.st.overrides["1"] = "missing";
  assert.deepStrictEqual(syncRound(A, folder).conflicts, []);
  const rb = syncRound(B, folder);
  assert.deepStrictEqual(rb.conflicts.map((c) => [c.path.join("."), c.base, c.local, c.remote]), [["settings.key_format", "camelot", "musical", "openkey"]]);
  assert.deepStrictEqual([B.st.settings.key_format, folder.get(DOC.settings).settings.key_format, B.st.overrides["1"]], ["musical", "openkey", "missing"]);
  assert.strictEqual(syncRound(B, folder).conflicts.length, 1, "asked again until the user chooses");
  syncRound(B, folder, { resolutions: choose(rb.conflicts, "local") });
  syncRound(A, folder);
  assert.deepStrictEqual([A.st.settings.key_format, B.st.settings.key_format], ["musical", "musical"]);
});
test("codec: originals after conversion is each computer's own: never sent or taken, and an older DJ HQ's value stays in the folder", () => {
  const { A, B, folder } = joined();
  syncRound(A, folder);
  A.st.settings.originals = "delete";
  syncRound(A, folder);
  syncRound(B, folder);
  assert.ok(!("originals" in folder.get(DOC.settings).settings), "not sent");
  assert.strictEqual(B.st.settings.originals, undefined, "not taken");
  // an older DJ HQ had shared "keep" (A knew it), then wrote "trash": no question, nothing taken,
  // and A's next write still holds that record
  folder.get(DOC.settings).settings.originals = "trash";
  const base = clone(A.bases.get(DOC.settings));
  base.settings.originals = "keep";
  A.bases.set(DOC.settings, base);
  A.st.settings.key_format = "openkey";
  const ra = syncRound(A, folder);
  assert.deepStrictEqual(ra.conflicts, []);
  assert.ok(ra.published.includes(DOC.settings));
  assert.strictEqual(A.st.settings.originals, "delete");
  assert.deepStrictEqual([folder.get(DOC.settings).settings.originals, folder.get(DOC.settings).settings.key_format], ["trash", "openkey"]);
  const next = syncRound(A, folder);
  assert.deepStrictEqual([next.published, next.conflicts, folder.get(DOC.settings).settings.originals], [[], [], "trash"]);
});
test("codec: of two playlist snapshots the newer read wins, without asking", () => {
  const { A, B, folder } = joined();
  A.st.libraries[0].playlist = pl("one", [1, 2, 4]); A.st.libraries[0].snap_at = 3000;
  B.st.libraries[0].playlist = pl("one", [1, 2, 5]); B.st.libraries[0].snap_at = 2500;
  syncRound(A, folder);
  const rb = syncRound(B, folder);
  assert.deepStrictEqual(rb.conflicts, []);
  assert.deepStrictEqual(B.st.libraries[0].playlist.tracks.map((t) => t.id), ["1", "2", "4"]);
  B.st.libraries[0].playlist = pl("one", [1, 2, 4, 6]); B.st.libraries[0].snap_at = 4000;
  A.st.libraries[0].playlist = pl("one", [1]); A.st.libraries[0].snap_at = 3500;
  syncRound(B, folder);
  syncRound(A, folder);
  assert.deepStrictEqual(A.st.libraries[0].playlist.tracks.map((t) => t.id), ["1", "2", "4", "6"]);
});
test("codec: a folder mapped later brings its marks; a computer never deletes what it can't see", () => {
  const { A, B, folder } = joined();
  B.st.collection.roots.push({ id: "r3", uid: R3, path: "E:\\Sets" });
  B.files[R3] = ["Set1.wav"];
  syncRound(B, folder);
  assert.strictEqual(B.st.cues["E:\\Sets\\Set1.wav"][0].comment, "intro");
  // A's file is gone there (deleted, never synced here): B's records of it stay in the folder
  delete A.st.cues["/Users/a/Music/House/Other Song.mp3"];
  A.files[R1] = A.files[R1].filter((x) => x !== "House/Other Song.mp3");
  syncRound(A, folder);
  assert.ok(folder.get(DOC.files).f[`@${R1}/House/Other Song.mp3`].cues, "A without the file doesn't delete its marks");
  // deleted while the file wasn't there: A couldn't tell that from "not here", so the file
  // coming back brings the folder's cues back with it (nothing is lost on a guess)
  A.files[R1].push("House/Other Song.mp3");
  syncRound(A, folder);
  assert.strictEqual(A.st.cues["/Users/a/Music/House/Other Song.mp3"][0].kind, "hot");
  // with the file there, deleting the cues is a deletion everywhere
  delete A.st.cues["/Users/a/Music/House/Other Song.mp3"];
  assert.deepStrictEqual(syncRound(A, folder).published, [DOC.files]);
  syncRound(B, folder);
  assert.ok(!B.st.cues["C:\\Users\\b\\Muzyka\\other song.mp3"]);
});
test("codec: a shortcut goes to every computer as the documents hold it (format 2; the page reads Mod as that computer's key)", () => {
  const { A, B, folder } = joined();
  assert.deepStrictEqual(B.prefs.keys, { $v: 2, "cue.loop": "Mod+KeyL" }, "B had no set: it starts format 2");
  B.prefs.keys["play.toggle"] = "Mod+Meta+KeyP";   // Ctrl+Windows+P on B
  syncRound(B, folder);
  assert.strictEqual(folder.get(DOC.settings).prefs.keys["play.toggle"], "Mod+Meta+KeyP");
  const ra = syncRound(A, folder);
  assert.deepStrictEqual([A.prefs.keys["play.toggle"], A.prefs.keys.$v, ra.published, ra.refused.filter((x) => x.startsWith(DOC.settings))], ["Mod+Meta+KeyP", 2, [], []]);
  assert.strictEqual(A.prefs.keys["cue.loop"], "Mod+KeyL", "A's set saved before formats (Meta+KeyL) was made format 2 with A's platform");
  A.prefs.keys["play.toggle"] = "Mod+KeyO";
  assert.deepStrictEqual(syncRound(A, folder).published, [DOC.settings]);
  syncRound(B, folder);
  assert.strictEqual(B.prefs.keys["play.toggle"], "Mod+KeyO");
});
test("codec: a newer DJ HQ's values and keys pass through an older one untouched", () => {
  const { A, folder } = joined();
  const s = folder.get(DOC.settings);
  s.device = "cdj-9000"; s.a_newer_block = { x: 1 }; s.settings.a_newer_setting = 5;
  folder.get(DOC.tracks).t["1"].a_newer_mark = "z";
  const r = syncRound(A, folder);
  assert.deepStrictEqual([A.st.device, r.published], ["cdj-3000", []], "a player model this version doesn't know: not used, not overwritten");
  A.prefs.theme = "light";
  A.st.overrides["1"] = "have";
  syncRound(A, folder);
  const s2 = folder.get(DOC.settings);
  assert.deepStrictEqual([s2.device, s2.a_newer_block, s2.settings.a_newer_setting, s2.prefs.theme, folder.get(DOC.tracks).t["1"].a_newer_mark],
    ["cdj-9000", { x: 1 }, 5, "light", "z"]);
  A.st.device = "nxs2";
  syncRound(A, folder);
  assert.strictEqual(folder.get(DOC.settings).device, "nxs2", "changed here: this computer's choice is the newer one");
});
test("codec: playlists added and removed on one computer, an index that arrives before its document", () => {
  const { A, B, folder } = joined();
  A.st.libraries = A.st.libraries.filter((l) => l.uid !== L2);
  syncRound(A, folder);
  syncRound(B, folder);
  assert.deepStrictEqual(B.st.libraries.map((l) => l.uid), [L1]);
  folder.get(DOC.collection).playlists[L3] = { pos: 5 };
  const r = syncRound(B, folder);
  assert.deepStrictEqual([B.st.libraries.length, r.published], [1, []], "not here yet: waits, deletes nothing");
  assert.ok(folder.get(DOC.collection).playlists[L3]);
  folder.set(D.playlistDoc(L3), { url: "https://soundcloud.com/dj/sets/three", snapshot: { at: 9, playlist: plDoc("three", [7]) } });
  syncRound(B, folder);
  assert.deepStrictEqual(B.st.libraries.map((l) => [l.uid, l.id, l.playlist.title]), [[L1, "lib1", "one"], [L3, "lib2", "three"]]);
  syncRound(A, folder);
  assert.deepStrictEqual(A.st.libraries.map((l) => l.uid), [L1, L3]);
});
test("codec: hints stick, a secret another computer shared stays, nothing churns", () => {
  const { A, B, folder } = joined();
  A.info["/Users/a/Music/Dup/Same.mp3"] = { size: 1234, dur: 100 };   // retagged
  assert.deepStrictEqual(syncRound(A, folder).published, []);
  // B shares its secret (the user said yes there); A, which leaves secrets out, keeps it in the folder
  B.includePrivateLinks = true;
  B.st.libraries[0].url = "https://soundcloud.com/dj/sets/one/s-BbB22";
  syncRound(B, folder);
  assert.strictEqual(folder.get(D.playlistDoc(L1)).url, "https://soundcloud.com/dj/sets/one/s-BbB22");
  syncRound(A, folder);
  assert.strictEqual(A.st.libraries[0].url, "https://soundcloud.com/dj/sets/one/s-BbB22");
  assert.deepStrictEqual(syncRound(A, folder).published, [], "A doesn't take the shared secret away");
  assert.strictEqual(folder.get(D.playlistDoc(L1)).url, "https://soundcloud.com/dj/sets/one/s-BbB22");
  // A's own secret (L2) never went out; B's copy without it doesn't remove it from A
  assert.strictEqual(A.st.libraries[1].url, "https://soundcloud.com/dj/sets/two/s-Secret1");
  // a short link may hide a secret: not written, the folder keeps its link
  A.st.libraries[1].url = "https://on.soundcloud.com/AbCdE";
  assert.deepStrictEqual(syncRound(A, folder).published, []);
  assert.strictEqual(folder.get(D.playlistDoc(L2)).url, "https://soundcloud.com/dj/sets/two");
});
// ---------------- one SoundCloud playlist, once ----------------

/** uids below and above L1 */
const LOW = "0a0a0a0a0a0a0a0a", HIGH = "9999999999999999";
const ONE = "https://soundcloud.com/dj/sets/one";
/** a library a computer added by itself, under its own uid */
const ownLib = (id, uid, url, playlist, o = {}) => ({ id, uid, dir: "", url, playlist, snap_at: 900, ...o });
const libOf = (m, uid) => m.st.libraries.find((l) => l.uid === uid);
const uidsOf = (m) => m.st.libraries.map((l) => l.uid).sort();
const indexOfFolder = (folder) => Object.keys(folder.get(DOC.collection).playlists).sort();
const askedAboutPlaylists = (r) => r.conflicts.filter((c) => c.doc === DOC.collection || D.docKind(c.doc) === "playlist").map((c) => c.doc + " " + c.path.join("."));
const noneJoined = (x) => assert.deepStrictEqual([[...x.uids], [...x.adopted], [...x.joined]], [[], [], []]);

test("same playlist: one a computer added under its own uid joins the folder's, whatever the spelling of the link", () => {
  for (const uid of [LOW, HIGH]) {
    const A = A0(), B = B0(), folder = new Map();
    syncRound(A, folder);
    B.st.libraries = [ownLib("lib7", uid, "https://www.soundcloud.com/DJ/sets/One?si=x", pl("one", [1, 2]))];
    B.st.active = "lib7";
    const r = syncRound(B, folder);
    assert.deepStrictEqual(B.st.libraries.map((l) => [l.id, l.uid]), [["lib7", L1], ["lib8", L2]], uid);
    assert.deepStrictEqual([B.st.active, libOf(B, L1).url, libOf(B, L1).seen_mark, libOf(B, L1).snap_at], ["lib7", ONE, 500, 1000]);
    assert.deepStrictEqual([indexOfFolder(folder), folder.has(D.playlistDoc(uid)), askedAboutPlaylists(r)], [[L1, L2], false, []]);
    const was = JSON.stringify(A.st), ra = syncRound(A, folder);
    assert.deepStrictEqual([ra.published, askedAboutPlaylists(ra)], [[], []]);
    assert.strictEqual(JSON.stringify(A.st), was, "A is as it was");
  }
});

/** A with a third playlist, B joined; then both computers and the folder hold it as the same as L1,
 *  as an earlier version left it (two uids for one playlist, both synced) */
function doubled(uid) {
  const A = A0(), B = B0(), folder = new Map();
  A.st.libraries.push(ownLib("lib3", uid, "https://soundcloud.com/dj/sets/three", pl("three", [8])));
  syncRound(A, folder);
  const first = syncRound(B, folder);
  syncRound(B, folder, { resolutions: choose(first.conflicts, "remote") });
  syncRound(A, folder);
  const snap = () => pl("one", [1, 2, 9]);
  const make = (d) => { d.url = ONE; d.snapshot = { at: 2000, playlist: snap() }; };
  make(folder.get(D.playlistDoc(uid)));
  for (const m of [A, B]) {
    make(m.bases.get(D.playlistDoc(uid)));
    Object.assign(libOf(m, uid), { url: ONE, playlist: snap(), snap_at: 2000 });
  }
  return { A, B, folder };
}

test("same playlist: two that were synced already are joined at the next sync, on both computers, under the smaller uid", () => {
  for (const uid of [LOW, HIGH]) {
    const { A, B, folder } = doubled(uid);
    const keep = uid < L1 ? uid : L1;
    Object.assign(libOf(A, uid), { seen_mark: 700, target: "/Users/a/Music/Techno" });
    A.st.active = "lib3";
    const acquired = A.st.acquired = { "lib1:1": 123, "lib3:1": 999, "lib3:9": 456 };
    const ra = syncRound(A, folder);
    assert.deepStrictEqual([...ra.same.joined], [["lib3", "lib1"]], uid);
    assert.deepStrictEqual(A.st.libraries.map((l) => [l.id, l.uid]), [["lib1", keep], ["lib2", L2]]);
    const l = libOf(A, keep);
    assert.deepStrictEqual([A.st.active, A.st.acquired, l.snap_at, l.playlist.tracks.map((t) => t.id), l.seen_mark, l.target, l.former_ids],
      ["lib1", { "lib1:1": 123, "lib1:9": 456 }, 2000, ["1", "2", "9"], 700, "/Users/a/Music/Techno", ["lib3"]]);
    assert.deepStrictEqual(acquired, { "lib1:1": 123, "lib3:1": 999, "lib3:9": 456 }, "the object before is left as it was");
    assert.deepStrictEqual([indexOfFolder(folder), askedAboutPlaylists(ra)], [[keep, L2].sort(), []]);
    const rb = syncRound(B, folder);
    assert.deepStrictEqual([rb.same.joined.size, uidsOf(B), askedAboutPlaylists(rb)], [1, [keep, L2].sort(), []]);
    assert.deepStrictEqual([libOf(B, keep).playlist.tracks.map((t) => t.id), libOf(B, keep).seen_mark], [["1", "2", "9"], 700]);
    for (const m of [A, B]) {
      const was = JSON.stringify(m.st), r = syncRound(m, folder);
      assert.deepStrictEqual(r.published, [], m.name + " has nothing more to say");
      assert.strictEqual(JSON.stringify(m.st), was);
      noneJoined(r.same);
    }
    assert.deepStrictEqual(indexOfFolder(folder), [keep, L2].sort());
  }
});

test("same playlist: joining never loses one that another computer or this one removed", () => {
  const lost = (...uids) => {
    const x = doubled(HIGH);
    for (const u of uids) delete x.folder.get(DOC.collection).playlists[u];
    syncRound(x.A, x.folder);
    return x;
  };
  let x = lost(L1);
  assert.deepStrictEqual([uidsOf(x.A), indexOfFolder(x.folder)], [[L2, HIGH], [L2, HIGH]], "the folder lost the smaller uid");
  x = lost(L1, HIGH);
  assert.deepStrictEqual([uidsOf(x.A), indexOfFolder(x.folder)], [[L2], [L2]], "the folder lost both");
  for (const removed of [L1, HIGH]) {
    const { A, folder } = doubled(HIGH);
    A.st.libraries = A.st.libraries.filter((l) => l.uid !== removed);
    syncRound(A, folder);
    assert.deepStrictEqual([uidsOf(A), indexOfFolder(folder)], [[L1, L2], [L1, L2]], "removed here: " + removed);
  }
});

test("same playlist: a uid that gave way and comes back (an older DJ HQ) leaves again, also when its document comes a round later", () => {
  const { A, folder } = doubled(HIGH);
  syncRound(A, folder);
  folder.get(DOC.collection).playlists[HIGH] = { pos: 5 };
  syncRound(A, folder);
  assert.deepStrictEqual([uidsOf(A), indexOfFolder(folder)], [[L1, L2], [L1, L2]]);
  const doc = folder.get(D.playlistDoc(HIGH));
  folder.delete(D.playlistDoc(HIGH));
  folder.get(DOC.collection).playlists[HIGH] = { pos: 5 };
  syncRound(A, folder);
  assert.deepStrictEqual([uidsOf(A), indexOfFolder(folder)], [[L1, L2], [L1, L2, HIGH]], "not known yet which playlist it is: carried");
  folder.set(D.playlistDoc(HIGH), doc);
  syncRound(A, folder);
  assert.deepStrictEqual([uidsOf(A), indexOfFolder(folder)], [[L1, L2], [L1, L2]]);
});

test("same playlist: private links not shared: both keep their secret, the folder gets none", () => {
  const A = A0(), B = B0(), folder = new Map(), link = "https://soundcloud.com/dj/sets/two/s-Secret1";
  syncRound(A, folder);
  B.st.libraries = [ownLib("lib1", HIGH, link, pl("two", [3]))];
  const r = syncRound(B, folder);
  syncRound(A, folder);
  assert.deepStrictEqual([uidsOf(B), uidsOf(A), askedAboutPlaylists(r)], [[L1, L2], [L1, L2], []]);
  assert.deepStrictEqual([libOf(B, L2).url, libOf(A, L2).url], [link, link]);
  assert.ok(!JSON.stringify([...folder.values()]).includes("s-Secret1"));
});

test("same playlist: without a link in the folder (a short link, not shared) title and tracks tell: the same ones join, others don't", () => {
  const short = "https://on.soundcloud.com/x";
  for (const ids of [[1, 2], [1, 2, 5]]) {
    const A = A0(), B = B0(), folder = new Map();
    Object.assign(A.st.libraries[0], { url: short, playlist: { ...pl("one", [1, 2]), url: short } });
    syncRound(A, folder);
    assert.strictEqual(folder.get(D.playlistDoc(L1)).url, "");
    B.st.libraries = [ownLib("lib1", HIGH, ONE, pl("one", ids))];
    syncRound(B, folder);
    const joins = ids.length === 2;
    assert.deepStrictEqual(uidsOf(B), joins ? [L1, L2] : [L1, L2, HIGH]);
    assert.strictEqual(libOf(B, joins ? L1 : HIGH).url, ONE, "B keeps its link");
  }
});

test("same playlist: two sets of one user whose names look like a secret stay two", () => {
  const A = A0(), B = B0(), folder = new Map();
  const set = (name, ids) => ({ ...pl(name, ids), title: "Mix" });
  A.st.libraries = [ownLib("lib1", L1, "https://soundcloud.com/dj/sets/s-one", set("s-one", [1])),
                    ownLib("lib2", L2, "https://soundcloud.com/dj/sets/s-two", set("s-two", [2]))];
  syncRound(A, folder);
  for (const m of [B, B, A]) noneJoined(syncRound(m, folder).same);
  assert.deepStrictEqual([uidsOf(A), uidsOf(B), indexOfFolder(folder)], [[L1, L2], [L1, L2], [L1, L2]]);
});

test("same playlist: two different move targets at a join are asked, neither is taken silently", () => {
  const A = A0(), B = B0(), folder = new Map(), house = "C:\\Users\\b\\Muzyka\\House";
  A.st.libraries[0].target = "/Users/a/Music/Techno";
  syncRound(A, folder);
  B.dirs = new Set([house, "C:\\Users\\b\\Muzyka\\Techno"]);
  B.st.libraries = [ownLib("lib1", HIGH, ONE, pl("one", [1, 2]), { target: house })];
  const r = syncRound(B, folder);
  assert.deepStrictEqual(askedAboutPlaylists(r), [D.playlistDoc(L1) + " target"]);
  assert.deepStrictEqual([libOf(B, L1).target, folder.get(D.playlistDoc(L1)).target], [house, `@${R1}/Techno`]);
});

test("same playlist: the folder's shared link stays when the computer that joins spells it otherwise", () => {
  const link = "https://soundcloud.com/dj/sets/two/s-Secret1";
  for (const mine of ["https://soundcloud.com/DJ/sets/Two/s-Secret1", "https://soundcloud.com/DJ/sets/Two"]) {
    const A = A0(), B = B0(), folder = new Map();
    A.includePrivateLinks = true;
    syncRound(A, folder);
    B.st.libraries = [ownLib("lib1", HIGH, mine, pl("two", [3]))];
    syncRound(B, folder);
    syncRound(A, folder);
    assert.deepStrictEqual([uidsOf(B), folder.get(D.playlistDoc(L2)).url, libOf(A, L2).url], [[L1, L2], link, link], mine);
    assert.deepStrictEqual(syncRound(B, folder).published.filter((d) => D.docKind(d) === "playlist"), [], mine);
  }
});

test("same playlist: a short link here is not replaced by the same playlist's address without access", () => {
  const short = "https://on.soundcloud.com/TestShort", full = ONE + "/s-AbC1";
  const shortLib = () => ({ url: short, playlist: { ...pl("one", [1, 2]), url: short } });
  // A holds the short link, B joins with the full private one; neither shares
  const A = A0(), B = B0(), folder = new Map();
  Object.assign(A.st.libraries[0], shortLib());
  syncRound(A, folder);
  B.st.libraries = [ownLib("lib1", HIGH, full, pl("one", [1, 2]))];
  syncRound(B, folder);
  syncRound(A, folder);
  assert.deepStrictEqual([folder.get(D.playlistDoc(L1)).url, libOf(A, L1).url, libOf(B, L1).url], [ONE, short, full]);
  assert.deepStrictEqual(syncRound(A, folder).published, []);
  // another playlist set as the link elsewhere still arrives
  Object.assign(libOf(B, L1), { url: "https://soundcloud.com/dj/sets/three", playlist: pl("three", [8]), snap_at: 3000 });
  syncRound(B, folder);
  syncRound(A, folder);
  assert.strictEqual(libOf(A, L1).url, "https://soundcloud.com/dj/sets/three");
  // B holds the short link and joins the folder's address without access
  const A2 = A0(), B2 = B0(), folder2 = new Map();
  syncRound(A2, folder2);
  B2.st.libraries = [ownLib("lib1", HIGH, short, pl("one", [1, 2]))];
  syncRound(B2, folder2);
  assert.deepStrictEqual([uidsOf(B2), libOf(B2, L1).url, folder2.get(D.playlistDoc(L1)).url], [[L1, L2], short, ONE]);
  // two of one computer joined: the short link is the one that stays
  const A3 = A0();
  A3.st.libraries.push(ownLib("lib3", HIGH, short, pl("one", [1, 2])));
  syncRound(A3, new Map());
  assert.deepStrictEqual([uidsOf(A3), libOf(A3, L1).url], [[L1, L2], short]);
});

test("same playlist: private links not shared by either, spelled otherwise: both keep their secret", () => {
  const link = "https://soundcloud.com/dj/sets/two/s-Secret1", other = "https://soundcloud.com/DJ/sets/Two/s-Secret1";
  const A = A0(), B = B0(), folder = new Map();
  syncRound(A, folder);
  B.st.libraries = [ownLib("lib1", HIGH, other, pl("two", [3]))];
  syncRound(B, folder);
  syncRound(A, folder);
  assert.deepStrictEqual([libOf(A, L2).url, libOf(B, L2).url], [link, other]);
  assert.ok(!JSON.stringify([...folder.values()]).includes("s-Secret1"));
  // the folder's addresses written in another spelling (an older DJ HQ) take no secret away either:
  // the link, and the address in the snapshot that "Open on SoundCloud" uses
  libOf(A, L2).playlist.url = link;
  const doc = folder.get(D.playlistDoc(L2));
  doc.url = doc.snapshot.playlist.url = "https://soundcloud.com/DJ/sets/Two";
  doc.snapshot.at = 5000;
  for (const m of [A, B, A]) assert.deepStrictEqual(syncRound(m, folder).published.filter((d) => D.docKind(d) === "playlist"), []);
  assert.deepStrictEqual([libOf(A, L2).url, libOf(B, L2).url, libOf(A, L2).playlist.url], [link, other, link]);
  assert.ok(!JSON.stringify([...folder.values()]).includes("s-Secret1"));
});

/** A holds a phone app's short link, B joins with the full private one; neither shares */
function shortAndFull(snapAt) {
  const short = "https://on.soundcloud.com/TestShort";
  const A = A0(), B = B0(), folder = new Map();
  Object.assign(A.st.libraries[0], { url: short, playlist: { ...pl("one", [1, 2]), url: short } });
  syncRound(A, folder);
  B.st.libraries = [ownLib("lib1", HIGH, ONE + "/s-AbC1", pl("one", [1, 2]), { snap_at: snapAt })];
  syncRound(B, folder);
  return { A, B, folder, short };
}

test("same playlist: a short link stays when the playlist gained a track before this computer was back", () => {
  const { A, B, folder, short } = shortAndFull(900);
  Object.assign(libOf(B, L1), { playlist: pl("one", [1, 2, 3]), snap_at: 3000 });
  syncRound(B, folder);
  syncRound(A, folder);
  assert.deepStrictEqual([libOf(A, L1).url, libOf(A, L1).playlist.tracks.map((t) => t.id)], [short, ["1", "2", "3"]]);
  Object.assign(libOf(B, L1), { playlist: pl("one", [3, 4]), snap_at: 4000 });
  syncRound(B, folder);
  syncRound(A, folder);
  assert.strictEqual(libOf(A, L1).url, short);
});

test("same playlist: a link changed to a copy with the same title and tracks arrives where a short link is", () => {
  // the address known from the folder's snapshot (newer than A's), or only from the folder's link
  for (const snapAt of [2000, 900]) {
    const { A, B, folder, short } = shortAndFull(snapAt);
    syncRound(A, folder);
    assert.strictEqual(libOf(A, L1).url, short);
    const copy = "https://soundcloud.com/second-account/sets/one";
    Object.assign(libOf(B, L1), { url: copy, playlist: { ...pl("one", [1, 2]), url: copy }, snap_at: 5000 });
    syncRound(B, folder);
    syncRound(A, folder);
    assert.strictEqual(libOf(A, L1).url, copy, String(snapAt));
  }
});

test("same playlist: a link changed on another computer arrives where only a short link is known", () => {
  const short = "https://on.soundcloud.com/TestShort", link = "https://soundcloud.com/second-account/sets/mix";
  const A = A0(), B = B0(), folder = new Map();
  A.st.libraries = [ownLib("lib1", L1, short, { ...pl("Mix", [1, 2]), url: short })];
  syncRound(A, folder);
  syncRound(B, folder);
  Object.assign(libOf(B, L1), { url: link, playlist: { ...pl("Mix", [1, 3]), url: link }, snap_at: 2000 });
  syncRound(B, folder);
  syncRound(A, folder);
  assert.deepStrictEqual([libOf(A, L1).url, libOf(A, L1).playlist.tracks.map((t) => t.id)], [link, ["1", "3"]]);
  for (const m of [A, B]) assert.deepStrictEqual(syncRound(m, folder).published, [], m.name);
});

test("private links not shared: a short link inside a playlist's snapshot stays out of the folder", () => {
  const short = "https://on.soundcloud.com/TestShort";
  const A = A0(), folder = new Map();
  Object.assign(A.st.libraries[0], { url: short, playlist: { ...pl("one", [1, 2]), url: short } });
  syncRound(A, folder);
  assert.ok(!JSON.stringify([...folder.values()]).includes("on.soundcloud.com"));
  assert.deepStrictEqual([libOf(A, L1).url, libOf(A, L1).playlist.url], [short, short], "this computer keeps its own");
  assert.deepStrictEqual(syncRound(A, folder).published, []);
});

test("private links shared by one computer only: its short link inside the snapshot stays in the folder, nothing is rewritten", () => {
  const short = "https://on.soundcloud.com/TestShort";
  // B is new, or synced with A before
  for (const { A, B, folder } of [{ A: A0(), B: B0(), folder: new Map() }, joined()]) {
    A.includePrivateLinks = true;
    Object.assign(A.st.libraries[0], { url: short, playlist: { ...pl("one", [1, 2]), url: short }, snap_at: 2000 });
    for (const m of [A, B, A]) {
      syncRound(m, folder);
      const d = folder.get(D.playlistDoc(L1));
      assert.deepStrictEqual([d.url, d.snapshot.playlist.url], [short, short], m.name);
    }
    for (const m of [A, B]) assert.deepStrictEqual(syncRound(m, folder).published.filter((d) => D.docKind(d) === "playlist"), [], m.name);
  }
});

test("playlist link keys; the originals of a joined library are counted, restored and cleaned, and its id is never given again", async () => {
  const k = core.playlistKey;
  for (const u of ["soundcloud.com/DJ/sets/One?si=x", "https://m.soundcloud.com/dj/sets/one/", "https://soundcloud.com/dj/sets/one/s-AbC1"])
    assert.strictEqual(k(u), "dj/sets/one", u);
  assert.strictEqual(k("https://soundcloud.com/DJ/likes"), "dj/likes");
  for (const u of ["", "https://on.soundcloud.com/x", "https://soundcloud.com/dj/sets", "https://soundcloud.com/you/likes", "https://example.com/dj/sets/one"])
    assert.strictEqual(k(u), null, u);
  assert.strictEqual(core.nextLibId([{ id: "lib2", former_ids: ["lib9"] }, { id: "lib4" }]), "lib10");

  core.shutdown();
  const data = tmpDir("former-data"), music = tmpDir("former-music"), former = path.join(data, "originals", "lib9");
  core.init(data, false);
  await core.collectionOp({ op: "add_root", dir: music });
  core.STATE.libraries = [{ id: "lib2", uid: L1, dir: "", url: ONE, playlist: pl("one", [1]), former_ids: ["lib9"] }];
  core.STATE.active = "lib2";
  core.saveState();
  fs.mkdirSync(path.join(former, "@r1"), { recursive: true });
  fs.writeFileSync(path.join(former, "@r1", "a.mp3"), Buffer.alloc(3000, 1));
  fs.writeFileSync(path.join(former, "relative.mp3"), Buffer.alloc(10, 1));   // an older key: meant that library's own folders
  fs.writeFileSync(path.join(music, "a.mp3"), Buffer.alloc(2000, 2));
  assert.strictEqual(core.backupBytes(core.STATE.libraries[0]), 3000);
  const restored = await core.restoreAll();
  assert.deepStrictEqual([restored.restore_report.done, restored.restore_report.errors, fs.statSync(path.join(music, "a.mp3")).size], [1, [], 3000]);
  assert.ok(!fs.existsSync(path.join(music, "relative.mp3")));
  assert.strictEqual(fs.statSync(path.join(data, "originals", "lib2", "replaced", "a.mp3")).size, 2000, "the file in its place is kept");
  const cleaned = await core.cleanBackups();
  assert.deepStrictEqual([cleaned.clean_report, fs.existsSync(former)], [{ freed_bytes: 5000, files: 2 }, true]);
  const real = global.fetch;
  global.fetch = async () => { throw new Error("offline"); };
  try { await assert.rejects(core.libraryOp({ op: "add", url: "https://soundcloud.com/dj/sets/new" })); }
  finally { global.fetch = real; }
  assert.deepStrictEqual(core.STATE.libraries.map((l) => l.id), ["lib2", "lib10"]);
  core.shutdown();
});

test("a joined playlist that is removed: its former ids stay taken; any other removed one, added again, finds its originals", async () => {
  core.shutdown();
  const data = tmpDir("retired-data"), music = tmpDir("retired-music");
  core.init(data, false);
  await core.collectionOp({ op: "add_root", dir: music });
  const root = "@" + core.STATE.collection.roots[0].id;
  const backup = (id, name) => {
    const f = path.join(data, "originals", id, root, name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, Buffer.alloc(3000, 1));
    return f;
  };
  core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1])), ownLib("lib2", L2, "https://soundcloud.com/dj/sets/two", pl("two", [3])),
                          ownLib("lib3", HIGH, ONE, pl("one", [1]))];
  core.STATE.active = "lib2";
  S.joinSame(core.STATE, { base: null, remote: null, env: {} });
  core.saveState();
  const old = backup("lib3", "a.mp3");
  await core.libraryOp({ op: "remove", id: "lib1" });
  const real = global.fetch;
  global.fetch = async () => { throw new Error("offline"); };
  const add = () => assert.rejects(core.libraryOp({ op: "add", url: "https://soundcloud.com/dj/sets/new" }));
  try {
    await add();
    assert.deepStrictEqual(core.STATE.libraries.map((l) => l.id), ["lib2", "lib4"]);
    await core.cleanBackups();
    assert.ok(fs.existsSync(old), "the joined playlist's original is still there");
    // a playlist that was never joined, removed and added again: its id and so its originals are back
    backup("lib4", "b.mp3");
    fs.writeFileSync(path.join(music, "b.mp3"), Buffer.alloc(10, 2));
    await core.libraryOp({ op: "remove", id: "lib4" });
    await add();
    assert.deepStrictEqual(core.STATE.libraries.map((l) => l.id), ["lib2", "lib4"]);
    assert.strictEqual((await core.restoreAll()).restore_report.done, 1);
    assert.strictEqual(fs.statSync(path.join(music, "b.mp3")).size, 3000);
  } finally { global.fetch = real; }
  // a state that comes in whole (an import, a sync) keeps the joined ids taken
  const next = clone(core.STATE);
  delete next.retired_ids;
  core.replaceState(next);
  assert.deepStrictEqual(core.STATE.retired_ids, ["lib3"]);
  core.shutdown();
});

/** core on a fresh data folder with one music folder: `backup(id, name)` keeps an original of a file of
 *  the collection under originals/<id>/; `add(url)` adds a playlist that can't be read (offline) */
async function withOriginals(name) {
  core.shutdown();
  const data = tmpDir(name + "-data"), music = tmpDir(name + "-music");
  core.init(data, false);
  await core.collectionOp({ op: "add_root", dir: music });
  const root = "@" + core.STATE.collection.roots[0].id;
  return {
    data, music,
    /** `key`: the folder under originals/<id>/ ("": a backup from before the collection) */
    backup: (id, file, key = root) => {
      const f = path.join(data, "originals", id, key, file);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, Buffer.alloc(3000, 1));
      fs.writeFileSync(path.join(music, file), Buffer.alloc(10, 2));
      return f;
    },
    size: (file) => fs.statSync(path.join(music, file)).size,
    restored: async () => (await core.restoreAll()).restore_report.done,
    add: async (url) => {
      const real = global.fetch;
      global.fetch = async () => { throw new Error("offline"); };
      try { await assert.rejects(core.libraryOp({ op: "add", url }), { code: "sc_offline" }); } finally { global.fetch = real; }
      return core.STATE.libraries[core.STATE.libraries.length - 1];
    },
  };
}
const TWO = "https://soundcloud.com/dj/sets/two";

test("a removed playlist added again after others were joined: it has its id and its originals back, another playlist gets neither", async () => {
  const w = await withOriginals("again");
  try {
    core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1])), ownLib("lib2", L2, TWO, pl("two", [3])), ownLib("lib3", HIGH, ONE, pl("one", [1]))];
    core.STATE.active = "lib1";
    S.joinSame(core.STATE, { base: null, remote: null, env: {} });
    core.saveState();
    w.backup("lib2", "a.mp3");
    await core.libraryOp({ op: "remove", id: "lib2" });
    assert.strictEqual((await w.add("https://soundcloud.com/dj/sets/new")).id, "lib4");
    assert.deepStrictEqual([await w.restored(), w.size("a.mp3")], [0, 10], "they aren't the other playlist's");
    const back = await w.add(TWO);
    assert.deepStrictEqual([back.id, back.former_ids], ["lib2", undefined]);
    assert.deepStrictEqual([await w.restored(), w.size("a.mp3")], [1, 3000]);
  } finally { core.shutdown(); }
});

test("a new playlist never gets an id with originals on disk: cleaning its backups deletes nobody else's", async () => {
  const w = await withOriginals("not-mine");
  try {
    // two copies of one playlist, each with an original, removed one after the other
    core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1])), ownLib("lib3", L2, TWO, pl("two", [3]), { aiff_from: { "@r1/x.wav": "@r1/x.aiff" } }),
                            ownLib("lib4", HIGH, TWO, pl("two", [3]), { aiff_from: { "@r1/y.wav": "@r1/y.aiff" } })];
    core.STATE.active = "lib1";
    core.saveState();
    const a = w.backup("lib3", "a.mp3"), b = w.backup("lib4", "b.mp3");
    await core.libraryOp({ op: "remove", id: "lib4" });
    await core.libraryOp({ op: "remove", id: "lib3" });
    const other = await w.add("https://soundcloud.com/dj/sets/new");
    assert.ok(!["lib3", "lib4"].includes(other.id), other.id);
    assert.deepStrictEqual([(await core.cleanBackups()).clean_report.files, fs.existsSync(a), fs.existsSync(b)], [0, true, true]);
    const back = await w.add(TWO);
    assert.deepStrictEqual([back.id, back.former_ids, back.aiff_from], ["lib3", ["lib4"], { "@r1/x.wav": "@r1/x.aiff", "@r1/y.wav": "@r1/y.aiff" }]);
    assert.deepStrictEqual([await w.restored(), w.size("a.mp3"), w.size("b.mp3")], [2, 3000, 3000]);

    // a folder nothing remembers (a playlist removed by an older DJ HQ)
    const n = 1 + Math.max(...core.STATE.libraries.map((l) => Number(l.id.slice(3))), 4);
    const old = w.backup("lib" + n, "c.mp3");
    assert.notStrictEqual((await w.add("https://soundcloud.com/dj/sets/newer")).id, "lib" + n);
    assert.deepStrictEqual([(await core.cleanBackups()).clean_report.files, fs.existsSync(old)], [0, true]);
  } finally { core.shutdown(); }
});

test("a removed copy of a playlist: its originals go to the copy that stays", async () => {
  const w = await withOriginals("copy-stays");
  try {
    const two = (id, uid, o) => ownLib(id, uid, TWO, pl("two", [3]), o);
    core.STATE.libraries = [two("lib1", LOW, { aiff_from: { "@r1/x.wav": "@r1/x.aiff" } }),
                            two("lib2", HIGH, { aiff_from: { "@r1/x.wav": "@r1/other.aiff", "@r1/y.wav": "@r1/y.aiff" } })];
    core.STATE.active = "lib1";
    core.saveState();
    w.backup("lib2", "a.mp3");
    await core.libraryOp({ op: "remove", id: "lib2" });
    const view = await core.libraryOp({ op: "add", url: TWO });
    const l = core.STATE.libraries[0];
    assert.deepStrictEqual([view.library_known, core.STATE.libraries.length, core.STATE.removed_libs], [true, 1, undefined]);
    assert.deepStrictEqual([await w.restored(), w.size("a.mp3")], [1, 3000]);
    assert.deepStrictEqual([l.former_ids, core.STATE.retired_ids, l.aiff_from], [["lib2"], ["lib2"], { "@r1/x.wav": "@r1/x.aiff", "@r1/y.wav": "@r1/y.aiff" }]);
  } finally { core.shutdown(); }
});

test("a removed copy of a playlist: originals another playlist has now are not handed to the copy that stays", async () => {
  const w = await withOriginals("copy-owned");
  try {
    core.STATE.libraries = [ownLib("lib1", LOW, "https://soundcloud.com/dj/sets/three", pl("three", [4])), ownLib("lib2", HIGH, TWO, pl("two", [3]))];
    core.STATE.active = "lib1";
    core.saveState();
    const own = w.backup("lib2", "a.mp3");
    // removed, added again (its id and originals back; the old entry stays), then given another link
    await core.libraryOp({ op: "remove", id: "lib2" });
    const back = await w.add(TWO);
    assert.strictEqual(back.id, "lib2");
    Object.assign(back, { url: ONE, playlist: pl("one", [1]) });
    // two copies of the old link, one of them removed
    core.STATE.libraries.push(ownLib("lib3", L1, TWO, pl("two", [3])), ownLib("lib4", L2, TWO, pl("two", [3])));
    core.STATE.active = "lib3";
    core.saveState();
    await core.libraryOp({ op: "remove", id: "lib4" });
    assert.deepStrictEqual([core.STATE.libraries[2].former_ids, core.STATE.removed_libs], [undefined, undefined]);
    assert.deepStrictEqual([(await core.cleanBackups()).clean_report.files, fs.existsSync(own)], [0, true]);
  } finally { core.shutdown(); }
});

test("originals parked for a playlist that is here (removed by an earlier build): adding its link gives them to it, also when its first read had failed", async () => {
  for (const read of [true, false]) {
    const w = await withOriginals("copy-parked-" + (read ? "read" : "unread"));
    try {
      core.STATE.libraries = [ownLib("lib1", LOW, TWO, read ? pl("two", [3]) : null)];
      core.STATE.active = "lib1";
      core.STATE.removed_libs = { "dj/sets/two": { ids: ["lib2"] }, "dj/sets/one": { ids: ["lib7"] } };
      core.saveState();
      w.backup("lib2", "a.mp3");
      if (read) assert.strictEqual((await core.libraryOp({ op: "add", url: TWO })).library_known, true);
      else await w.add(TWO);
      assert.deepStrictEqual([core.STATE.libraries.map((l) => [l.id, l.former_ids]), core.STATE.removed_libs],
        [[["lib1", ["lib2"]]], { "dj/sets/one": { ids: ["lib7"] } }]);
      assert.deepStrictEqual([await w.restored(), w.size("a.mp3")], [1, 3000]);
    } finally { core.shutdown(); }
  }
});

test("a copy of a playlist another computer removed: its originals go to the copy that stays", async () => {
  const w = await withOriginals("copy-synced");
  try {
    const st = core.STATE;
    st.libraries = [ownLib("lib1", LOW, TWO, pl("two", [3])), ownLib("lib2", HIGH, TWO, pl("two", [3]))];
    st.active = "lib1";
    w.backup("lib2", "a.mp3");
    const env = { roots: [], aliases: new S.Aliases(), resolved: new Map(), playlistData: () => null };
    const r = S.applyDoc(DOC.collection, st, {}, [{ key: JSON.stringify(["playlists", HIGH]), path: ["playlists", HIGH], has: false }], env);
    assert.deepStrictEqual([r.libraries.removed, st.libraries[0].former_ids, st.removed_libs], [["lib2"], ["lib2"], undefined]);
    assert.deepStrictEqual([await w.restored(), w.size("a.mp3")], [1, 3000]);
  } finally { core.shutdown(); }
});

/** size and modification time of a file, as AppState.backups_of records them */
const stampOf = (p) => { const st = fs.statSync(p); return st.size + ":" + st.mtimeMs; };
test("a rename reaches the originals kept for a removed playlist: Restore originals writes the renamed file, never another recording under the old name", async () => {
  const ffmpeg = require("ffmpeg-static");
  for (const rename of ["before the removal", "after the removal"]) {
    core.shutdown();
    const data = tmpDir("parked-rename-data"), music = tmpDir("parked-rename-music");
    core.init(data, false);
    try {
      await core.collectionOp({ op: "add_root", dir: music });
      const root = "@" + core.STATE.collection.roots[0].id;
      const wav = (file, bits, f = 440) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-f", "lavfi", "-i", `sine=f=${f}:d=1`, "-c:a", `pcm_s${bits}le`, "-ar", "44100", file]);
        return fs.readFileSync(file);
      };
      const recording = path.join(music, "Recording.wav"), gone = path.join(music, "Gone.wav");
      const original = wav(path.join(data, "originals", "lib2", root, "Recording.wav"), 24);
      wav(recording, 16);
      core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1])), ownLib("lib2", HIGH, TWO, pl("two", [1]), { aiff_from: { [gone]: recording } })];
      core.STATE.active = "lib1";
      core.STATE.assigned = { 1: recording };
      core.STATE.backups_of = { lib2: { files: { [recording]: stampOf(recording) } } };   // (as the Convert that made the backup records it)
      core.saveState();
      const remove = () => core.libraryOp({ op: "remove", id: "lib2" });
      if (rename === "after the removal") await remove();
      assert.strictEqual((await core.renameFiles({ pattern: "at" })).rename_report.done, 1);
      const renamed = core.STATE.assigned[1];
      assert.notStrictEqual(renamed, recording);
      if (rename === "before the removal") await remove();
      assert.deepStrictEqual(core.STATE.removed_libs["dj/sets/two"].aiff_from, { [gone]: renamed }, rename);
      const other = wav(recording, 16, 880);
      const real = global.fetch;
      global.fetch = async () => { throw new Error("offline"); };
      try { await assert.rejects(core.libraryOp({ op: "add", url: TWO }), { code: "sc_offline" }); } finally { global.fetch = real; }
      await core.restoreAll();
      assert.ok(fs.readFileSync(recording).equals(other), rename + ": the other recording is as it was");
      assert.ok(fs.readFileSync(renamed).equals(original), rename + ": the renamed file has the original's bytes");
    } finally { core.shutdown(); }
  }
});

/** the folder the app runs in is one with another "a.mp3" while `fn` runs; that file must stay as it is */
async function inOtherFolder(fn) {
  const was = process.cwd(), dir = tmpDir("cwd");
  fs.writeFileSync(path.join(dir, "a.mp3"), Buffer.alloc(20, 3));
  process.chdir(dir);
  try { await fn(); } finally { process.chdir(was); }
  assert.ok(fs.readFileSync(path.join(dir, "a.mp3")).equals(Buffer.alloc(20, 3)), "the file of the app's folder is as it was");
}

test("originals from before the collection (relative keys): Restore originals reads them with the folders of the library they were made for, whoever has them now, and never with the folder the app runs in", async () => {
  const late = (st) => {   // joined, then another computer's link change comes late
    const same = S.joinSame(st, { base: null, remote: null, env: {} });
    const records = [...same.took].map(([gone, t]) => ({ gone, ...t, key: core.libraryKey(st.libraries[0]), at: 0 }));
    S.unjoinLate(st, records, () => [{ url: TWO }]);
    st.active = st.libraries.find((l) => l.uid === HIGH).id;
  };
  for (const how of ["comes back with its library", "comes back with a new library", "removed and added again", "removed, a copy stays", "never had folders"]) {
    const w = await withOriginals("legacy-" + how.replace(/[^a-z]+/g, "-"));
    try {
      await inOtherFolder(async () => {
        const st = core.STATE, other = tmpDir("legacy-other");
        fs.writeFileSync(path.join(other, "a.mp3"), Buffer.alloc(10, 2));
        const old = w.backup("lib2", "a.mp3", "");
        const two = how.startsWith("comes back") ? ONE : TWO;
        st.libraries = [ownLib("lib1", LOW, how.startsWith("removed and") ? "https://soundcloud.com/dj/sets/three" : two, pl("one", [1])),
                        ownLib("lib2", HIGH, two, pl("one", [1]), how === "never had folders" ? {} : { dir: w.music })];
        if (how === "comes back with a new library") st.libraries[0].dir = other;
        st.active = "lib2";
        core.saveState();
        if (how.startsWith("comes back")) {
          late(st);
          const l = st.libraries;
          assert.deepStrictEqual(l.map((x) => x.uid), [LOW, HIGH], how);
          assert.strictEqual(l[1].id === "lib2", how === "comes back with its library", how);
          st.active = l[0].id;
          assert.strictEqual(await w.restored(), 0, how + ": not the other playlist's");
          st.active = l[1].id;
        } else if (how !== "never had folders") {
          await core.libraryOp({ op: "remove", id: "lib2" });
          if (how === "removed and added again") assert.strictEqual((await w.add(TWO)).id, "lib2");
          else assert.strictEqual((await core.libraryOp({ op: "add", url: TWO })).library_known, true);
        }
        const none = how === "never had folders";
        assert.deepStrictEqual([await w.restored(), w.size("a.mp3")], none ? [0, 10] : [1, 3000], how);
        assert.strictEqual(fs.statSync(path.join(other, "a.mp3")).size, 10, how);
        if (how === "removed, a copy stays") {
          // (and the file that was in its place)
          assert.strictEqual((await core.buildView()).backup_bytes, 3010);
          assert.deepStrictEqual([(await core.cleanBackups()).clean_report, fs.existsSync(old)], [{ freed_bytes: 3010, files: 2 }, false]);
        }
      });
    } finally { core.shutdown(); }
  }
});

test("originals of a former id from before the collection, its folders not known: not restored, not counted, and Clean up leaves them", async () => {
  const w = await withOriginals("legacy-unknown");
  try {
    await inOtherFolder(async () => {
      core.STATE.libraries = [ownLib("lib1", LOW, TWO, pl("two", [3]), { dir: w.music, former_ids: ["lib2"] })];
      core.STATE.active = "lib1";
      core.saveState();
      const old = w.backup("lib2", "a.mp3", ""), sub = w.backup("lib2", "b.mp3"), gone = w.backup("lib2", "c.mp3", "replaced");
      assert.strictEqual((await core.buildView()).backups, 1, "b.mp3 alone");
      assert.deepStrictEqual([await w.restored(), w.size("a.mp3"), w.size("b.mp3")], [1, 10, 3000]);
      // (and the file that was in b.mp3's place)
      assert.strictEqual((await core.buildView()).backup_bytes, 6010);
      const view = await core.cleanBackups();
      assert.deepStrictEqual([view.clean_report, view.backup_bytes], [{ freed_bytes: 6010, files: 3 }, 0]);
      assert.deepStrictEqual([old, sub, gone].map((f) => fs.existsSync(f)), [true, false, false]);
      assert.deepStrictEqual((await core.cleanBackups()).clean_report, { freed_bytes: 0, files: 0 });
    });
  } finally { core.shutdown(); }
});

test("Clean up leaves what Restore originals has no place for, under every id of the playlist: an id parked by an older build, and what was set aside", async () => {
  for (const how of ["taken over by the playlist that is here", "its own id again"]) {
    const w = await withOriginals("unplaced-" + how.replace(/[^a-z]+/g, "-"));
    try {
      await inOtherFolder(async () => {
        const here = how.startsWith("taken");
        core.STATE.libraries = [ownLib("lib1", LOW, here ? TWO : ONE, pl("two", [3]))];
        core.STATE.active = "lib1";
        core.STATE.removed_libs = { "dj/sets/two": { ids: ["lib2"] } };   // (no backups_of: its folders were never kept)
        core.saveState();
        const old = w.backup("lib2", "a.mp3", ""), aside = w.backup("lib2", "b.mp3", "@@"), root = w.backup("lib2", "c.mp3", "@r9");
        if (here) assert.strictEqual((await core.libraryOp({ op: "add", url: TWO })).library_known, true, how);
        else assert.strictEqual((await w.add(TWO)).id, "lib2", how);
        assert.deepStrictEqual([await w.restored(), w.size("a.mp3")], [0, 10], how);
        assert.strictEqual((await core.buildView()).backup_bytes, 3000, how + ": the removed folder's alone");
        assert.deepStrictEqual((await core.cleanBackups()).clean_report, { freed_bytes: 3000, files: 1 }, how);
        assert.deepStrictEqual([old, aside, root].map((f) => fs.existsSync(f)), [true, true, false], how);
      });
    } finally { core.shutdown(); }
  }
});

test("a rename reaches the originals a playlist took over under their old keys: Restore originals writes the renamed file, never another recording under the old name", async () => {
  for (const how of ["an old relative key", "both keys", "the new name's key is taken", "only the letter case changes"]) {
    core.shutdown();
    const data = tmpDir("old-key-data"), music = tmpDir("old-key-music");
    core.init(data, false);
    try {
      await core.collectionOp({ op: "add_root", dir: music });
      const root = "@" + core.STATE.collection.roots[0].id, dir = path.join(data, "originals", "lib2");
      const name = how.includes("letter case") ? "u - t1.wav" : "Recording.wav", recording = path.join(music, name);
      // (the letter case: a backup under the new kind of key, which the new name's key is on macOS and Windows)
      const original = tune(path.join(dir, how.includes("letter case") ? root : "", name), 0.05, 24);
      tune(recording, 0.05);
      core.STATE.libraries = [ownLib("lib1", LOW, TWO, pl("two", [1])), ownLib("lib2", HIGH, TWO, pl("two", [1]), { dir: music })];
      core.STATE.active = "lib1";
      core.STATE.assigned = { 1: recording };
      core.saveState();
      await core.libraryOp({ op: "remove", id: "lib2" });
      assert.deepStrictEqual(core.STATE.libraries[0].former_ids, ["lib2"], how);
      const second = how === "both keys" ? tune(path.join(dir, root, name), 0.09, 24) : null;
      const taken = how.includes("taken") ? tune(path.join(dir, root, "U - T1.wav"), 0.13, 24) : null;
      assert.strictEqual((await core.renameFiles({ pattern: "at" })).rename_report.done, 1, how);
      const renamed = core.STATE.assigned[1];
      assert.strictEqual(path.basename(renamed), "U - T1.wav", how);
      const aside = path.join(dir, "@@"), set = fs.existsSync(aside) ? fs.readdirSync(aside).map((f) => fs.readFileSync(path.join(aside, f))) : [];
      // after the rename no backup goes back to the old name, and none is lost
      assert.ok(!fs.readdirSync(dir).includes(name), how);
      assert.deepStrictEqual(fs.readdirSync(path.join(dir, root)), ["U - T1.wav"], how);
      assert.strictEqual(set.length, second || taken ? 1 : 0, how);
      if (second) assert.ok(set[0].equals(original), how + ": the extra one is kept");
      if (taken) assert.ok(set[0].equals(taken) && fs.readFileSync(path.join(dir, root, "U - T1.wav")).equals(original), how + ": the other recording's is the one set aside");
      const other = how.includes("letter case") ? null : tune(recording, 0.17);
      assert.strictEqual((await core.restoreAll()).restore_report.done, 1, how);
      assert.ok(fs.readFileSync(renamed).equals(second || original), how + ": the renamed file");
      if (other) assert.ok(fs.readFileSync(recording).equals(other), how + ": the other recording is as it was");
    } finally { core.shutdown(); }
  }
});

test("a removed playlist's original follows a renamed file only while it is the one DJ HQ made the backup of, whatever has the name when the playlist is removed", async () => {
  const ffmpeg = require("ffmpeg-static");
  for (const how of ["converted", "converted, tagged and restarted", "made an AIFF", "made an AIFF from FLAC", "restored, then converted again",
                     "replaced before the removal", "made an AIFF, replaced before the removal", "converted over an older backup of unknown origin"]) {
    core.shutdown();
    const data = tmpDir("made-from-data"), music = tmpDir("made-from-music");
    core.init(data, false);
    try {
      await core.collectionOp({ op: "add_root", dir: music });
      const root = "@" + core.STATE.collection.roots[0].id, dir = path.join(data, "originals", "lib2");
      const flac = how.includes("FLAC"), aiff = how.includes("AIFF");
      const make = (file, f, bits = 16) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${f}:d=1`,
          "-c:a", file.endsWith(".flac") ? "flac" : `pcm_s${bits}${file.endsWith(".aif") ? "be" : "le"}`, "-ar", "44100", file]);
        return fs.readFileSync(file);
      };
      const source = path.join(music, flac ? "Recording.flac" : "Recording.wav");
      const original = make(source, 440, 24);
      core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1])), ownLib("lib2", HIGH, TWO, pl("two", [1]))];
      core.STATE.active = "lib2";
      core.STATE.assigned = { 1: source };
      core.STATE.device = "xdj-700";
      core.saveState();
      const backup = path.join(dir, root, path.basename(source));
      if (how.includes("older backup")) { fs.mkdirSync(path.dirname(backup), { recursive: true }); fs.copyFileSync(source, backup); }
      const convert = async () => assert.deepStrictEqual([(await core.convertAll()).convert_report.done], [1], how);
      if (flac || !aiff) await convert();
      else await core.wavToAiff(core.STATE.libraries[1], source);
      if (how.startsWith("restored")) { assert.strictEqual((await core.restoreAll()).restore_report.done, 1, how); await convert(); }
      let recording = core.STATE.assigned[1];
      assert.strictEqual(path.extname(recording), aiff ? ".aif" : ".wav", how);
      if (how.includes("tagged")) {
        const was = fs.readFileSync(recording);
        await core.tagAll({ replace: true });
        assert.ok(!fs.readFileSync(recording).equals(was), "tagged");
        core.shutdown();
        core.init(data, false);
      }
      if (how.includes("replaced")) make(recording, 880);
      const content = fs.readFileSync(recording);
      core.STATE.active = "lib1";
      core.saveState();
      await core.libraryOp({ op: "remove", id: "lib2" });
      assert.strictEqual((await core.renameFiles({ pattern: "at" })).rename_report.done, 1, how);
      const renamed = core.STATE.assigned[1];
      assert.notStrictEqual(renamed, recording, how);
      const real = global.fetch;
      global.fetch = async () => { throw new Error("offline"); };
      try { await assert.rejects(core.libraryOp({ op: "add", url: TWO }), { code: "sc_offline" }); } finally { global.fetch = real; }
      const follows = !how.includes("replaced") && !how.includes("older backup");
      assert.strictEqual((await core.restoreAll()).restore_report.done, follows ? 1 : 0, how);
      if (!follows) {
        assert.ok(fs.readFileSync(renamed).equals(content), how + ": the renamed recording is as it was");
        assert.ok(fs.readFileSync(path.join(dir, "@@", path.basename(source))).equals(original), how + ": the original is still there");
      } else if (aiff) {
        assert.deepStrictEqual([fs.readFileSync(source).equals(original), fs.existsSync(renamed)], [true, false], how);
      } else assert.ok(fs.readFileSync(renamed).equals(original), how + ": the renamed file has the original's bytes");
    } finally { core.shutdown(); }
  }
});

test("a rename of another recording that took the name of a removed playlist's file: the original kept for that playlist is not attached to it, and stays", async () => {
  const ffmpeg = require("ffmpeg-static");
  for (const how of ["the same file", "the same file, tagged by DJ HQ meanwhile", "another recording", "another recording, an original from before the collection",
                     "another recording, under the AIFF its WAV became", "removed by an earlier build"]) {
    core.shutdown();
    const data = tmpDir("reused-data"), music = tmpDir("reused-music");
    core.init(data, false);
    try {
      await core.collectionOp({ op: "add_root", dir: music });
      const root = "@" + core.STATE.collection.roots[0].id, dir = path.join(data, "originals", "lib2");
      const aiff = how.includes("AIFF"), old = how.includes("before the collection");
      const make = (file, f, bits = "s16") => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${f}:d=1`, "-c:a", `pcm_${bits}${file.endsWith(".aif") ? "be" : "le"}`, "-ar", "44100", file]);
        return fs.readFileSync(file);
      };
      const wavFile = path.join(music, "Recording.wav"), recording = aiff ? path.join(music, "Recording.aif") : wavFile;
      const kept = path.join(dir, old ? "" : root, "Recording.wav");
      const original = make(kept, 440, "s24");
      make(recording, 440);
      core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1])), ownLib("lib2", HIGH, TWO, pl("two", [1]),
        { ...(old ? { dir: music } : {}), ...(aiff ? { aiff_from: { [wavFile]: recording } } : {}) })];
      core.STATE.active = "lib1";
      core.STATE.assigned = { 1: recording };
      core.STATE.backups_of = { lib2: { files: { [recording]: stampOf(recording) } } };   // (as the Convert that made the backup records it)
      core.saveState();
      await core.libraryOp({ op: "remove", id: "lib2" });
      if (how === "removed by an earlier build") { delete core.STATE.backups_of; core.saveState(); }   // (no stamp was recorded then)
      if (how.includes("tagged")) {
        const was = fs.readFileSync(recording);
        await core.tagAll({ replace: true });
        assert.ok(!fs.readFileSync(recording).equals(was), "tagged");
      }
      const other = how.startsWith("another") ? make(recording, 880) : fs.readFileSync(recording);
      const follows = how.startsWith("the same");
      // a file set aside before, of the same name
      const aside = path.join(dir, "@@", "Recording.wav");
      fs.mkdirSync(path.dirname(aside), { recursive: true });
      fs.writeFileSync(aside, "earlier");
      assert.strictEqual((await core.renameFiles({ pattern: "at" })).rename_report.done, 1, how);
      const renamed = core.STATE.assigned[1];
      assert.notStrictEqual(renamed, recording);
      const again = path.join(dir, "@@", "Recording (2).wav");
      assert.strictEqual(fs.readFileSync(aside, "utf8"), "earlier", how);
      assert.deepStrictEqual([fs.existsSync(kept), fs.existsSync(again)], [false, !follows], how);
      if (!follows) assert.ok(fs.readFileSync(again).equals(original), how + ": the original is still there");
      if (aiff) assert.deepStrictEqual(core.STATE.removed_libs["dj/sets/two"].aiff_from, {}, how);
      const late = make(wavFile, 660);   // and one more under the old name
      const real = global.fetch;
      global.fetch = async () => { throw new Error("offline"); };
      try { await assert.rejects(core.libraryOp({ op: "add", url: TWO }), { code: "sc_offline" }); } finally { global.fetch = real; }
      assert.strictEqual((await core.restoreAll()).restore_report.done, follows ? 1 : 0, how);
      assert.ok(fs.readFileSync(renamed).equals(follows ? original : other), how + ": the renamed file");
      assert.ok(fs.readFileSync(wavFile).equals(late), how + ": the file under the old name");
    } finally { core.shutdown(); }
  }
});

/** a WAV (AIFF, FLAC) whose loudness rises and falls at its own pace: one "recording" per `rate`, as far as
 *  the sound tells (a plain sine says nothing about which one it is); `o`: its length, its sample rate,
 *  and an edit of it (how it sounds from one second to another, for ffmpeg's aevalsrc; SOUND: as it was) */
function tune(file, rate, bits = 16, o = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const sound = `0.7*sin(2*PI*440*t)*(0.5+0.45*sin(2*PI*${rate}*t*t))`;
  execFileSync(require("ffmpeg-static"), ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i",
    `aevalsrc=${o.edit ? `if(between(t\\,${o.edit[0]}\\,${o.edit[1]})\\,${o.edit[2].replace("SOUND", sound)}\\,${sound})` : sound}:d=${o.d || 12}:s=${o.sr || 44100}`,
    ...(file.endsWith(".flac") ? [] : ["-c:a", `pcm_s${bits}${/\.aiff?$/.test(file) ? "be" : "le"}`]), file]);
  return fs.readFileSync(file);
}
/** core on a fresh data folder with one music folder, offline while a playlist is added again */
async function renaming(name, run) {
  core.shutdown();
  const data = tmpDir(name + "-data"), music = tmpDir(name + "-music");
  core.init(data, false);
  try {
    await core.collectionOp({ op: "add_root", dir: music });
    await run({
      data, music, root: "@" + core.STATE.collection.roots[0].id,
      again: async (url) => {
        const real = global.fetch;
        global.fetch = async () => { throw new Error("offline"); };
        try { await assert.rejects(core.libraryOp({ op: "add", url }), { code: "sc_offline" }); } finally { global.fetch = real; }
      },
      aside: (id) => {
        const dir = path.join(data, "originals", id, "@@");
        return fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f))) : [];
      },
      rename: async (how, ext = ".wav") => {
        assert.strictEqual((await core.renameFiles({ pattern: "at" })).rename_report.done, 1, how);
        assert.strictEqual(path.basename(core.STATE.assigned[1]), "U - T1" + ext, how);
        return core.STATE.assigned[1];
      },
    });
  } finally { core.shutdown(); }
}

test("a rename in a playlist that is here takes an original under an old relative key along only while it is of that recording", async () => {
  for (const how of ["the recording it was made of", "another recording that took its name"]) {
    await renaming("old-key-whose", async (w) => {
      const recording = path.join(w.music, "Recording.wav");
      const original = tune(path.join(w.data, "originals", "lib1", "Recording.wav"), 0.05, 24);
      const content = tune(recording, how.startsWith("another") ? 0.13 : 0.05);
      core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1]), { dir: w.music })];
      core.STATE.active = "lib1";
      core.STATE.assigned = { 1: recording };
      core.saveState();
      const renamed = await w.rename(how), follows = how.startsWith("the recording");
      assert.strictEqual((await core.restoreAll()).restore_report.done, follows ? 1 : 0, how);
      assert.ok(fs.readFileSync(renamed).equals(follows ? original : content), how + ": the renamed file");
      assert.deepStrictEqual(w.aside("lib1").map((b) => b.equals(original)), follows ? [] : [true], how + ": kept for recovery by hand");
    });
  }
});

test("a rename takes an original of unknown origin along only when all of its sound is the file's: a version that differs anywhere stays as it is", async () => {
  const other = "0.5*sin(2*PI*660*t)";
  for (const [how, edit, o] of [
    ["another intro", [0, 8, other]], ["another end", [79.5, 80, other]], ["another part in the middle", [28, 32, other]],
    ["a short break", [30, 30.05, "0"]], ["a brighter intro", [0, 8, "SOUND+0.2*sin(2*PI*11000*t)"]],
    ["a quiet high part", [28, 32, "SOUND+0.005*sin(2*PI*15000*t)"]], ["a file that can't be read to its end", null, { cut: true }],
    ["the same, from 48 kHz", null, { sr: 48000, same: true }], ["the same, with silence in both", null, { silence: [70, 80, "0"], same: true }],
  ]) {
    await renaming("whole-sound", async (w) => {
      const { cut, sr, same, silence } = o || {}, name = cut ? "Recording.flac" : "Recording.wav", recording = path.join(w.music, name);
      const kept = path.join(w.data, "originals", "lib1", name);   // (an old relative key, no record of what it is of)
      let original = tune(kept, 0.05, 24, { d: 80, sr, edit: silence }), content = tune(recording, 0.05, 16, { d: 80, edit: edit || silence });
      if (sr) {   // (the recording: that one converted)
        execFileSync(require("ffmpeg-static"), ["-nostdin", "-v", "error", "-y", "-i", kept, "-c:a", "pcm_s16le", "-ar", "44100", recording]);
        content = fs.readFileSync(recording);
      }
      if (cut) {
        original = content = original.subarray(0, Math.floor(original.length * 0.93));
        for (const f of [kept, recording]) fs.writeFileSync(f, content);
      }
      core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1]), { dir: w.music })];
      core.STATE.active = "lib1";
      core.STATE.assigned = { 1: recording };
      core.saveState();
      const renamed = await w.rename(how, path.extname(name));
      assert.strictEqual((await core.restoreAll()).restore_report.done, same ? 1 : 0, how);
      assert.ok(fs.readFileSync(renamed).equals(same ? original : content), how + ": the renamed file");
      assert.deepStrictEqual(w.aside("lib1").map((b) => b.equals(original)), same ? [] : [true], how + ": kept for recovery by hand");
    });
  }
});

test("a rename onto a name a removed copy's original has: that original is set aside, unless it is of this recording", async () => {
  for (const how of ["taken over by the playlist that is here", "parked for a removed playlist", "of this recording", "of a WAV that became an AIFF"]) {
    await renaming("name-has-original", async (w) => {
      const recording = path.join(w.music, "Recording.wav"), name = path.join(w.music, "U - T1.wav");
      const parked = how.startsWith("parked"), same = how === "of this recording", aiff = how.includes("AIFF");
      const kept = path.join(w.data, "originals", "lib2", w.root, "U - T1.wav");
      const theirs = tune(kept, same ? 0.05 : 0.13, 24), content = tune(recording, 0.05);
      const other = path.join(w.music, "Other.aif");
      if (aiff) fs.writeFileSync(other, "the AIFF of the other WAV");
      const mine = aiff ? tune(path.join(w.data, "originals", "lib1", w.root, "Recording.wav"), 0.05, 24) : null;
      core.STATE.libraries = [ownLib("lib1", LOW, parked ? ONE : TWO, pl("two", [1])),
                              ownLib("lib2", HIGH, TWO, pl("two", [1]), aiff ? { aiff_from: { [name]: other } } : {})];
      core.STATE.active = "lib1";
      core.STATE.assigned = { 1: recording };
      core.saveState();
      await core.libraryOp({ op: "remove", id: "lib2" });
      await w.rename(how);
      if (parked) await w.again(TWO);
      assert.strictEqual((await core.restoreAll()).restore_report.done, same || mine ? 1 : 0, how);
      assert.ok(fs.readFileSync(name).equals(mine || (same ? theirs : content)), how + ": the renamed file");
      assert.deepStrictEqual(w.aside("lib2").map((b) => b.equals(theirs)), same ? [] : [true], how + ": kept for recovery by hand");
      if (aiff) assert.ok(fs.existsSync(other), how + ": the other playlist's AIFF stays");
    });
  }
});

test("a rename onto the name of an AIFF that is gone: the WAV it was made of is set aside, so Restore originals and Clean up leave the renamed file alone", async () => {
  for (const how of ["of a removed copy of the playlist", "of a removed playlist, added again", "of the playlist itself", "the name by its WAV only",
                     "the name by its WAV only, of a removed playlist, added again", "no original left", "the same recording", "an Undo of a rename"]) {
    await renaming("aiff-name", async (w) => {
      const parked = how.includes("added again"), itself = how.includes("itself") || how.includes("Undo"), same = how.startsWith("the same"), undo = how.includes("Undo");
      const start = path.join(w.music, "Recording.aif"), target = path.join(w.music, "U - T1.aif"), taken = undo ? start : target;
      const wavFile = taken.replace(/\.aif$/, ".wav"), id = itself ? "lib1" : "lib2";
      const content = tune(start, 0.05);
      const record = { [wavFile]: how.includes("WAV only") ? path.join(w.music, "Moved.aif") : taken };
      const ready = () => {   // (the AIFF made of that WAV is gone)
        if (how === "no original left") { fs.mkdirSync(path.join(w.data, "originals", id), { recursive: true }); return null; }
        return tune(path.join(w.data, "originals", id, w.root, path.basename(wavFile)), same ? 0.05 : 0.13, 24);
      };
      let original = undo ? null : ready();
      core.STATE.libraries = [ownLib("lib1", LOW, parked ? ONE : TWO, pl("two", [1]), itself && !undo ? { aiff_from: record } : {}),
                              ...(itself ? [] : [ownLib("lib2", HIGH, TWO, pl("two", [1]), { aiff_from: record })])];
      core.STATE.active = "lib1";
      core.STATE.assigned = { 1: start };
      core.saveState();
      if (!itself) await core.libraryOp({ op: "remove", id: "lib2" });
      if (undo) {
        const refs = (await core.renameFiles({ pattern: "at" })).rename_report.undo;
        original = ready();
        core.STATE.libraries[0].aiff_from = record;
        assert.strictEqual((await core.historyUndo({ refs })).undo_report.done, 1, how);
      } else await w.rename(how, ".aif");
      assert.ok(fs.readFileSync(taken).equals(content), how + ": renamed");
      const records = [...core.STATE.libraries, ...Object.values(core.STATE.removed_libs || {})].map((x) => x.aiff_from || {}).filter((x) => Object.keys(x).length);
      assert.deepStrictEqual(records, same ? [record] : [], how + ": the record");
      if (parked) await w.again(TWO);
      const { done, aiff_undone } = (await core.restoreAll()).restore_report;
      assert.deepStrictEqual([done, aiff_undone], same ? [1, 1] : [0, 0], how);
      if (same) {
        assert.deepStrictEqual([fs.existsSync(taken), fs.readFileSync(wavFile).equals(original)], [false, true], how + ": it is that conversion's AIFF");
        return;
      }
      await core.cleanBackups();
      assert.ok(fs.readFileSync(taken).equals(content), how + ": the renamed file is as it was");
      assert.deepStrictEqual(w.aside(id).map((b) => b.equals(original)), original ? [true] : [], how + ": kept for recovery by hand");
    });
  }
});

test("a rename onto the name of an AIFF that is gone: of two playlists' WAVs of that name only the other recording's is set aside, the right one still goes back", async () => {
  for (const how of ["the playlist's own is the right one", "the removed copy's is the right one"]) {
    await renaming("aiff-two", async (w) => {
      const own = how.includes("own is"), recording = path.join(w.music, "Recording.aif"), taken = path.join(w.music, "U - T1.aif"), wavFile = path.join(w.music, "U - T1.wav");
      tune(recording, 0.05);
      const wav = (id, right) => tune(path.join(w.data, "originals", id, w.root, "U - T1.wav"), right ? 0.05 : 0.13, 24);
      const first = wav("lib1", own), second = wav("lib2", !own), record = { [wavFile]: taken };
      core.STATE.libraries = [ownLib("lib1", LOW, TWO, pl("two", [1]), { aiff_from: record }), ownLib("lib2", HIGH, TWO, pl("two", [1]), { aiff_from: record })];
      core.STATE.active = "lib1";
      core.STATE.assigned = { 1: recording };
      core.saveState();
      await core.libraryOp({ op: "remove", id: "lib2" });
      await w.rename(how, ".aif");
      assert.deepStrictEqual(["lib1", "lib2"].map((id) => w.aside(id).length), own ? [0, 1] : [1, 0], how);
      assert.strictEqual((await core.restoreAll()).restore_report.aiff_undone, 1, how);
      await core.cleanBackups();
      assert.deepStrictEqual([fs.existsSync(taken), fs.readFileSync(wavFile).equals(own ? first : second)], [false, true], how);
      assert.ok(w.aside(own ? "lib2" : "lib1")[0].equals(own ? second : first), how + ": the other one is kept for recovery by hand");
    });
  }
});

test("a rename that fails leaves the file, its originals and the records as they were, so Restore originals and Clean up leave it alone", async () => {
  for (const how of ["the other recording's original can't be set aside", "the file's own original can't be moved", "a removed playlist's original can't be moved", "the file can't be renamed"]) {
    await renaming("rename-fails", async (w) => {
      const recording = path.join(w.music, "Recording.aif"), content = tune(recording, 0.05), target = path.join(w.music, "U - T1.aif");
      const at = (id, name) => path.join(w.data, "originals", id, w.root, name);
      const foreign = at("lib2", "U - T1.wav"), mine = at("lib1", "Recording.aif"), parked = at("lib3", "Recording.aif");
      tune(foreign, 0.13, 24);
      for (const f of [mine, parked]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.copyFileSync(recording, f); }
      core.STATE.libraries = [ownLib("lib1", LOW, TWO, pl("two", [1])), ownLib("lib2", HIGH, TWO, pl("two", [1]), { aiff_from: { [path.join(w.music, "U - T1.wav")]: target } }),
                              ownLib("lib3", L2, ONE, pl("one", [3]))];
      core.STATE.active = "lib1";
      core.STATE.assigned = { 1: recording };
      core.STATE.backups_of = { lib1: { files: { [recording]: stampOf(recording) } }, lib3: { files: { [recording]: stampOf(recording) } } };
      core.saveState();
      for (const id of ["lib2", "lib3"]) await core.libraryOp({ op: "remove", id });
      const was = () => JSON.stringify([fs.readdirSync(w.music), ["lib1", "lib2", "lib3"].map((id) => fs.readdirSync(path.join(w.data, "originals", id), { recursive: true }).map(String).filter((f) => /\.\w+$/.test(f)).sort()),
        core.STATE.assigned, core.STATE.backups_of, core.STATE.removed_libs, core.STATE.libraries.map((l) => l.aiff_from)]), before = was();
      const locked = how.startsWith("the other") ? foreign : how.startsWith("the file's") ? mine : how.startsWith("a removed") ? parked : recording;
      const real = fs.renameSync;
      let refused = 0;
      fs.renameSync = (a, b) => {
        if (a === locked) { refused++; throw Object.assign(new Error("locked"), { code: "EBUSY" }); }
        return real(a, b);
      };
      let report;
      try { report = (await core.renameFiles({ pattern: "at" })).rename_report; } finally { fs.renameSync = real; }
      assert.deepStrictEqual([refused, report.done, report.errors.length, report.undo], [1, 0, 1, []], how);
      assert.strictEqual(was(), before, how + ": nothing changed");
      assert.strictEqual((await core.restoreAll()).restore_report.aiff_undone, 0, how);
      await core.cleanBackups();
      assert.ok(fs.readFileSync(recording).equals(content), how + ": the file is as it was");
    });
  }
});

test("a WAV made an AIFF and renamed still goes back to its WAV, also when another playlist's record names a gone file that had the new name", async () => {
  for (const how of ["alone", "with the other record"]) {
    await renaming("aiff-back", async (w) => {
      const source = path.join(w.music, "Recording.wav"), original = tune(source, 0.05, 24);
      core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1])), ownLib("lib2", HIGH, TWO, pl("two", [3]))];
      core.STATE.active = "lib1";
      core.STATE.assigned = { 1: source };
      core.saveState();
      await core.wavToAiff(core.STATE.libraries[0], source);
      const other = path.join(w.music, "U - T1.wav");
      if (how.startsWith("with")) {
        tune(path.join(w.data, "originals", "lib2", w.root, "U - T1.wav"), 0.13, 24);
        core.STATE.libraries[1].aiff_from = { [other]: path.join(w.music, "U - T1.aif") };
      }
      const renamed = await w.rename(how, ".aif");
      assert.deepStrictEqual(core.STATE.libraries.map((l) => l.aiff_from || {}), [{ [source]: renamed }, {}], how);
      assert.strictEqual((await core.restoreAll()).restore_report.aiff_undone, 1, how);
      assert.deepStrictEqual([fs.readFileSync(source).equals(original), fs.existsSync(renamed), core.STATE.assigned[1]], [true, false, source], how);
      assert.strictEqual(w.aside("lib2").length, how === "alone" ? 0 : 1, how);
    });
  }
});

test("a rewrite that does not replace the file leaves the record of which file the original is of", async () => {
  for (const how of ["Write tags", "Convert"]) {
    await renaming("rewrite-fails", async (w) => {
      const recording = path.join(w.music, "Recording.wav");
      const original = tune(path.join(w.data, "originals", "lib2", w.root, "Recording.wav"), 0.05, 24);
      const content = tune(recording, 0.05, how === "Convert" ? 24 : 16);
      core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1])), ownLib("lib2", HIGH, TWO, pl("two", [1]))];
      core.STATE.active = "lib2";
      core.STATE.assigned = { 1: recording };
      core.STATE.device = "xdj-700";
      const stamp = stampOf(recording);
      core.STATE.backups_of = { lib2: { files: { [recording]: stamp } } };
      core.saveState();
      const real = fs.renameSync;
      let refused = 0;
      fs.renameSync = (a, b) => {
        if (b === recording) { refused++; throw Object.assign(new Error("locked"), { code: "EBUSY" }); }
        return real(a, b);
      };
      try { await (how === "Convert" ? core.convertAll() : core.tagAll({ replace: true })); } finally { fs.renameSync = real; }
      assert.deepStrictEqual([refused, fs.readFileSync(recording).equals(content)], [1, true], how);
      assert.deepStrictEqual(core.STATE.backups_of.lib2.files, { [recording]: stamp }, how);
      core.STATE.active = "lib1";
      core.saveState();
      await core.libraryOp({ op: "remove", id: "lib2" });
      const renamed = await w.rename(how);
      await w.again(TWO);
      assert.strictEqual((await core.restoreAll()).restore_report.done, 1, how);
      assert.ok(fs.readFileSync(renamed).equals(original), how + ": the renamed file has the original's bytes");
    });
  }
});

test("a synced removal that takes up the last originals parked for a playlist: the parked entry doesn't come back with the new state", async () => {
  const w = await withOriginals("parked-emptied");
  try {
    core.STATE.libraries = [ownLib("lib1", LOW, TWO, pl("two", [3])), ownLib("lib2", HIGH, TWO, pl("two", [3]))];
    core.STATE.active = "lib1";
    core.STATE.removed_libs = { "dj/sets/two": { ids: ["lib3"] } };
    core.saveState();
    w.backup("lib3", "a.mp3");
    const st = { ...core.STATE, libraries: clone(core.STATE.libraries) };   // (as the sync copies it)
    const env = { roots: [], aliases: new S.Aliases(), resolved: new Map(), playlistData: () => null };
    S.applyDoc(DOC.collection, st, {}, [{ key: JSON.stringify(["playlists", HIGH]), path: ["playlists", HIGH], has: false }], env);
    core.replaceState(st);
    assert.deepStrictEqual([core.STATE.libraries.map((l) => [l.id, l.former_ids]), core.STATE.removed_libs], [[["lib1", ["lib3"]]], undefined]);
  } finally { core.shutdown(); }
});

test("a joined playlist removed and added again: the originals under an id it took in are its own again, under a new id", async () => {
  const w = await withOriginals("again-joined");
  try {
    core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1])), ownLib("lib2", L2, TWO, pl("two", [3]), { former_ids: ["lib9"], aiff_from: { "@r1/x.wav": "@r1/x.aiff" } })];
    core.STATE.retired_ids = ["lib9"];
    core.STATE.active = "lib1";
    core.saveState();
    w.backup("lib9", "a.mp3");
    await core.libraryOp({ op: "remove", id: "lib2" });
    const back = await w.add(TWO + "?si=x");
    assert.notStrictEqual(back.id, "lib9");
    assert.deepStrictEqual([back.former_ids, back.aiff_from], [["lib9"], { "@r1/x.wav": "@r1/x.aiff" }]);
    assert.deepStrictEqual([await w.restored(), w.size("a.mp3")], [1, 3000]);
    // a state that comes in whole (an import, a sync) keeps what is remembered
    const known = clone(core.STATE.removed_libs), next = clone(core.STATE);
    delete next.removed_libs;
    core.replaceState(next);
    assert.deepStrictEqual([known, core.STATE.removed_libs], [{ "dj/sets/two": { ids: ["lib9"], aiff_from: { "@r1/x.wav": "@r1/x.aiff" } } }, known]);
  } finally { core.shutdown(); }
});

test("a playlist another computer removed and added again under another uid: its library has its id and its originals back", async () => {
  const w = await withOriginals("again-synced");
  try {
    const st = core.STATE;
    st.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1])), ownLib("lib2", L2, TWO, pl("two", [3])), ownLib("lib3", L1, "https://soundcloud.com/dj/sets/three", pl("three", [4]))];
    st.active = "lib1";
    w.backup("lib2", "a.mp3");
    const env = { roots: [], aliases: new S.Aliases(), resolved: new Map(), playlistData: (u) => u === HIGH ? { url: TWO } : null };
    const index = (uid, has) => S.applyDoc(DOC.collection, st, {}, [{ key: JSON.stringify(["playlists", uid]), path: ["playlists", uid], has, ...(has ? { value: { pos: 9 } } : {}) }], env);
    assert.deepStrictEqual(index(L2, false).libraries, { added: [], removed: ["lib2"] });
    assert.deepStrictEqual(index(HIGH, true).libraries, { added: ["lib2"], removed: [] });
    assert.deepStrictEqual(st.libraries.map((l) => [l.id, l.uid]), [["lib1", LOW], ["lib3", L1], ["lib2", HIGH]]);
    st.active = "lib2";   // Restore is the open playlist's
    assert.deepStrictEqual([await w.restored(), w.size("a.mp3")], [1, 3000]);
  } finally { core.shutdown(); }
});

test("the original of a joined library stays the backup: a later conversion doesn't hide it", async () => {
  core.shutdown();
  const data = tmpDir("kept-data"), music = tmpDir("kept-music");
  core.init(data, false);
  await core.collectionOp({ op: "add_root", dir: music });
  const root = "@" + core.STATE.collection.roots[0].id;
  const ffmpeg = require("ffmpeg-static");
  const wav = (file, bits) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=f=440:d=1", "-c:a", `pcm_s${bits}le`, "-ar", "44100", file]);
    return fs.readFileSync(file);
  };
  // lib9 (joined into lib2) prepared both files from 24-bit originals it kept
  const a = path.join(music, "a.wav"), b = path.join(music, "b.wav");
  const originalA = wav(path.join(data, "originals", "lib9", root, "a.wav"), 24);
  wav(path.join(data, "originals", "lib9", root, "b.wav"), 24);
  wav(a, 16);
  wav(b, 24);
  core.STATE.libraries = [ownLib("lib2", L1, ONE, pl("one", [1]), { former_ids: ["lib9"] })];
  core.STATE.active = "lib2";
  core.STATE.assigned = { 1: b };
  core.STATE.device = "xdj-700";
  core.saveState();
  const converted = await core.convertAll();   // b.wav down to 16 bit: no second backup of it
  assert.deepStrictEqual([converted.convert_report.done, converted.convert_report.errors], [1, []]);
  assert.ok(!fs.existsSync(path.join(data, "originals", "lib2", root, "b.wav")));
  await core.wavToAiff(core.STATE.libraries[0], a);
  await core.restoreAll();
  assert.ok(fs.readFileSync(a).equals(originalA), "the 24-bit original comes back");
  core.shutdown();
});

test("one playlist once (this computer): adding a link that is here opens that playlist, and a new link can't be another's", async () => {
  core.shutdown();
  core.init(tmpDir("known-data"), false);
  const secret = "https://soundcloud.com/dj/sets/two/s-Secret1";
  core.STATE.libraries = [ownLib("lib1", L1, ONE, pl("one", [1])), ownLib("lib2", L2, secret, pl("two", [3]))];
  core.STATE.active = "lib2";
  core.saveState();
  const real = global.fetch;
  let fetched = 0;
  global.fetch = async () => { fetched++; throw new Error("offline"); };
  try {
    const read = () => JSON.stringify(core.STATE.libraries.map((l) => [l.id, l.url, l.playlist, l.snap_at]));
    const was = read();
    const view = await core.libraryOp({ op: "add", url: "https://m.soundcloud.com/DJ/sets/One/?si=x" });
    assert.deepStrictEqual([view.library_known, view.active, view.libraries.length, fetched], [true, "lib1", 2, 0]);
    assert.strictEqual(read(), was, "its link and snapshot are not touched");

    const link = "https://soundcloud.com/dj/sets/new/s-New1";
    await assert.rejects(core.libraryOp({ op: "add", url: link }), { code: "sc_offline" });   // the first read fails: the library stays
    fetched = 0;
    // (the answer names the library that was read again: its page shows this attempt's reason)
    await assert.rejects(core.libraryOp({ op: "add", url: "https://soundcloud.com/dj/sets/new" }), { code: "sc_offline", body: { library: "lib3" } });
    assert.ok(fetched, "read again");
    assert.deepStrictEqual(core.STATE.libraries.map((l) => [l.id, l.url]), [["lib1", ONE], ["lib2", secret], ["lib3", link]], "no second one; the secret stays");
    assert.strictEqual(core.STATE.active, "lib3");

    fetched = 0;
    const before = JSON.stringify(core.STATE.libraries);
    await assert.rejects(core.libraryOp({ op: "set_url", id: "lib1", url: "https://soundcloud.com/dj/sets/Two" }), { code: "playlist_known" });
    assert.deepStrictEqual([JSON.stringify(core.STATE.libraries), fetched], [before, 0]);
  } finally { global.fetch = real; core.shutdown(); }
});

test("U4/U53 (P21): the wizard's add whose first read fails adds nothing, so sync has nothing to delete", async () => {
  const ctx = { platform: "linux", roots: [], aliases: new S.Aliases("linux"), includePrivateLinks: true, info: () => null };
  const published = () => {
    const enc = S.encodeAll(core.STATE, {}, ctx);
    return [[...enc.docs.keys()].filter((id) => D.docKind(id) === "playlist"), Object.keys(enc.docs.get(DOC.collection).playlists || {})];
  };
  const real = global.fetch;
  let fetched = 0;
  global.fetch = async () => { fetched++; throw new Error("offline"); };
  try {
    // 1) the only playlist: a failed first read leaves no playlist, in memory, on disk or in the sync documents
    core.shutdown();
    const data = tmpDir("wizard-add-data");
    core.init(data, false);
    const active = core.STATE.active;
    const link = "https://soundcloud.com/dj/sets/wizard-new";
    await assert.rejects(core.libraryOp({ op: "add", url: link, drop_failed: true }),
      (e) => e.code === "sc_offline" && !(e.body && "library" in e.body) || assert.fail(JSON.stringify(e.body)));
    assert.ok(fetched, "it did try to read");
    assert.deepStrictEqual(core.STATE.libraries, []);
    assert.strictEqual(core.STATE.active, active);
    core.shutdown();
    core.init(data, false);
    assert.deepStrictEqual(core.STATE.libraries, [], "nothing was saved");
    assert.deepStrictEqual(published(), [[], []], "no playlist document, none in the collection index");

    // 2) with a read playlist present, a failing wizard add leaves exactly that one, still active
    core.STATE.libraries = [ownLib("lib1", L1, ONE, pl("one", [1]))];
    core.STATE.active = "lib1";
    core.saveState();
    const was = JSON.stringify(core.STATE.libraries);
    await assert.rejects(core.libraryOp({ op: "add", url: "https://soundcloud.com/dj/sets/wizard-other", drop_failed: true }), { code: "sc_offline" });
    assert.deepStrictEqual([JSON.stringify(core.STATE.libraries), core.STATE.active], [was, "lib1"]);

    // 3) a never-read playlist that is here already (made by a plain add) was not created by this call: it stays
    await assert.rejects(core.libraryOp({ op: "add", url: link }), { code: "sc_offline", body: { library: "lib2" } });
    assert.deepStrictEqual(core.STATE.libraries.map((l) => l.id), ["lib1", "lib2"]);
    await assert.rejects(core.libraryOp({ op: "add", url: link, drop_failed: true }), { code: "sc_offline" });
    assert.deepStrictEqual(core.STATE.libraries.map((l) => l.id), ["lib1", "lib2"], "kept");
  } finally { global.fetch = real; core.shutdown(); }
});

test("machine document: paths per computer, a cloud folder's place, unmapped roots as null", () => {
  const A = A0();
  const cloud = [{ provider: "gdrive", label: "G", path: "/Users/a" }];
  const md = S.encodeMachine(A.st, { name: "Jan's Mac", platform: "darwin", app_version: "3.8.0", now: new Date(0), known: [R1, R2, R3], cloud,
                                     capabilities: { rekordbox: true } });
  assert.deepStrictEqual(md.roots, {
    [R1]: { path: "/Users/a/Music", subfolders: true, cloud: { provider: "gdrive", rel: "Music" } },
    [R2]: null,
    [R3]: { path: "/Users/a/Sets", cloud: { provider: "gdrive", rel: "Sets" } },
  });
  S.validateDoc(D.machineDoc(U.newMachineUuid()), md);
  // a capability only an older DJ HQ wrote still validates
  S.validateDoc(D.machineDoc(U.newMachineUuid()), { ...md, capabilities: { rekordbox: true, do_all: true } });
  // its own downloads folder (when chosen), with its place in a cloud drive: what a joining computer may offer to take
  const mi = S.encodeMachine(A.st, { name: "Jan's Mac", platform: "darwin", app_version: "3.8.0", now: new Date(0), cloud, inbox_dir: "/Users/a/Downloads/DJ" });
  assert.deepStrictEqual([mi.inbox_dir, mi.inbox_cloud], ["/Users/a/Downloads/DJ", { provider: "gdrive", rel: "Downloads/DJ" }]);
  assert.ok(!("inbox_cloud" in S.encodeMachine(A.st, { name: "x", platform: "darwin", app_version: "3.8.0", inbox_dir: "/Volumes/USB/dl" })));
  S.validateDoc(D.machineDoc(U.newMachineUuid()), mi);
  const id = D.machineDoc(U.newMachineUuid());
  for (const bad of [{ inbox_dir: 5 }, { inbox_dir: "" }, { inbox_dir: "/a\0b" }, { inbox_cloud: { provider: "gdrive", rel: "../x" } }, { inbox_cloud: { provider: "G D", rel: "x" } }])
    assert.throws(() => S.validateDoc(id, { ...mi, ...bad }), (e) => e.code === "sync_invalid", JSON.stringify(bad));
});
test("machine document: another computer's cloud place proposes this computer's folder", async () => {
  const wf = winFs(), win = await C.candidates({ platform: "win32", home: "C:\\Users\\jan", env: winEnv, fs: wf });
  const mac = { roots: { [R1]: { path: "/Users/jan/Library/CloudStorage/GoogleDrive-j/Mój dysk/Music/Techno", cloud: { provider: "gdrive", rel: "Music/Techno" } } } };
  assert.deepStrictEqual((await S.proposeRoot(R1, [mac, { roots: { [R1]: null } }], win, { fs: wf, platform: "win32" })).map((c) => c.path), ["G:\\My Drive\\Music\\Techno"]);
});

// ======================= store and core: ids =======================

test("machine id: made once, a copied data folder or a renamed computer is noticed", () => {
  const data = tmpDir("data");
  core.init(data, false);
  const mac = { hostname: "Jans-MacBook-Pro.local", platform: "darwin" };
  const a = store.machineInfo(mac);
  assert.ok(U.isMachineId(a.id));
  assert.deepStrictEqual([a.hostname, a.platform, a.changed], ["Jans-MacBook-Pro.local", "darwin", null]);
  assert.strictEqual(store.machineId({ hostname: "jans-macbook-pro", platform: "darwin" }), a.id);
  assert.strictEqual(store.machineInfo({ hostname: "JANS-MACBOOK-PRO", platform: "darwin" }).changed, null, "case and domain don't count");
  const pc = { hostname: "STUDIO-PC", platform: "win32" };
  assert.deepStrictEqual(store.machineInfo(pc).changed, { hostname: { was: "Jans-MacBook-Pro.local", now: "STUDIO-PC" }, platform: { was: "darwin", now: "win32" } });
  const kept = store.keepMachineId(pc);
  assert.deepStrictEqual([kept.id, kept.changed, kept.hostname], [a.id, null, "STUDIO-PC"]);
  const n = store.newMachineId(mac);
  assert.ok(n !== a.id && store.machineId(mac) === n && store.machineInfo(mac).changed === null);
});
test("machine id: a data folder copied to another computer with the same name and OS is noticed by the OS's own id for the computer", () => {
  const data = tmpDir("data-hw");
  core.init(data, false);
  const mac = { hostname: "Jans-MacBook-Pro.local", platform: "darwin", hw: "a".repeat(32) };
  const a = store.machineInfo(mac);
  assert.strictEqual(a.changed, null);
  const copy = { ...mac, hw: "b".repeat(32) };   // Migration Assistant: the same name comes along, the hardware is another
  assert.deepStrictEqual(store.machineInfo(copy).changed, { hardware: true });
  assert.strictEqual(store.machineInfo({ ...mac, hw: "" }).changed, null, "an id the OS doesn't give: not compared");
  const kept = store.keepMachineId(copy);
  assert.deepStrictEqual([kept.id, kept.changed], [a.id, null]);
  assert.deepStrictEqual(store.machineInfo(mac).changed, { hardware: true }, "the earlier hardware is the other computer now");
  assert.ok(store.newMachineId(mac) !== a.id && store.machineInfo(mac).changed === null);
  // an id an earlier build made (no hardware noted): this computer's, noted on the first run that reads it
  core.init(tmpDir("data-hw-old"), false);
  store.machineInfo({ hostname: "Studio", platform: "darwin" });
  assert.strictEqual(store.machineInfo({ hostname: "Studio", platform: "darwin", hw: "c".repeat(32) }).changed, null);
  assert.deepStrictEqual(store.machineInfo({ hostname: "Studio", platform: "darwin", hw: "d".repeat(32) }).changed, { hardware: true });
  assert.ok(/^([0-9a-f]{32})?$/.test(store.hardwareKey()), "only a hash of the OS's id is kept");
});
test("machine id: on the same hardware a changed host name is never asked about, and the stored one follows", () => {
  core.init(tmpDir("data-hw-name"), false);
  const at = (hostname, hw = "a".repeat(32)) => ({ hostname, platform: "darwin", hw });
  const a = store.machineInfo(at("Jans-MacBook-Pro.local"));
  for (const name of ["Jans-MacBook-Pro.local", "mac.home", "Jans-MacBook-Pro.local"]) {
    const m = store.machineInfo(at(name));
    assert.deepStrictEqual([m.changed, m.id, m.since, m.hostname], [null, a.id, a.since, name]);
  }
  assert.deepStrictEqual(store.machineInfo(at("Studio.local", "b".repeat(32))).changed, { hardware: true }, "the hardware alone says it");
});
test("machine id: without the OS's id for the computer the host name still decides", () => {
  core.init(tmpDir("data-hw-none"), false);
  store.machineInfo({ hostname: "Jans-MacBook-Pro.local", platform: "darwin", hw: "a".repeat(32) });
  assert.deepStrictEqual(store.machineInfo({ hostname: "mac.home", platform: "darwin", hw: "" }).changed,
    { hostname: { was: "Jans-MacBook-Pro.local", now: "mac.home" } });
});
test("uids: a new root gets one, a given one is kept unless taken; old states get theirs on load", async () => {
  const m1 = tmpDir("m1"), m2 = tmpDir("m2"), m3 = tmpDir("m3");
  const roots = () => core.STATE.collection.roots;
  for (const [dir, uid] of [[m1, undefined], [m2, "abcdefabcdefabcd"], [m3, "abcdefabcdefabcd"]]) {
    try { await core.collectionOp({ op: "add_root", dir, ...(uid ? { uid } : {}) }); } catch (e) { if (!roots().some((r) => r.path === dir)) throw e; }
  }
  const [r1, r2, r3] = roots().slice(-3);
  assert.ok(U.isUid(r1.uid) && r2.uid === "abcdefabcdefabcd" && U.isUid(r3.uid) && r3.uid !== r2.uid);
  const st = { collection: { roots: [{ id: "r1", path: "/a" }, { id: "r2", path: "/b", uid: "abcdefabcdefabcd" }, { id: "r3", path: "/c", uid: "abcdefabcdefabcd" }] },
               libraries: [{ id: "lib1", uid: "lib1" }, { id: "lib2", uid: "0123456789abcdef" }] };
  assert.strictEqual(core.ensureUids(st), true);
  const u = [...st.collection.roots, ...st.libraries].map((x) => x.uid);
  assert.ok(u.every(U.isUid) && new Set(u).size === 5 && u[1] === "abcdefabcdefabcd" && u[4] === "0123456789abcdef");
  assert.strictEqual(core.ensureUids(st), false, "once");
  // the database keeps them (no schema change: the collection is a kv row)
  core.shutdown();
  const data = core.dataDir();
  core.init(data, false);
  assert.deepStrictEqual(core.STATE.collection.roots.slice(-3).map((r) => r.uid), [r1.uid, r2.uid, r3.uid]);
});

// ======================= wave 2: what the orchestrator (src/sync.ts) builds on =======================

test("shortcut sets: \"$v\" says the format; a set without it is read with its writer's platform, never guessed", () => {
  assert.strictEqual(S.keysFormat(undefined), null);
  assert.strictEqual(S.keysFormat({ "cue.loop": "Meta+KeyL" }), null);
  assert.strictEqual(S.keysFormat({ $v: 2 }), 2);
  assert.strictEqual(S.keysFormat({ $v: "2" }), 0);
  assert.strictEqual(S.neutralCombo("Ctrl+Alt+KeyL", "win32"), "Mod+Alt+KeyL");
  assert.strictEqual(S.neutralCombo("Alt+Meta+KeyL", "darwin"), "Mod+Alt+KeyL");
  assert.strictEqual(S.neutralCombo("Ctrl+Meta+KeyP", "darwin"), "Mod+Ctrl+KeyP");
  const doc = (keys) => ({ settings: { key_format: "camelot" }, prefs: { theme: "dark", keys } });
  const win = S.normalizeKeys(doc({ "cue.loop": "Ctrl+KeyL", "play.toggle": "Ctrl+Meta+KeyP" }), "win32");
  assert.deepStrictEqual([win.keys_ok, win.data.prefs.keys], [true, { $v: 2, "cue.loop": "Mod+KeyL", "play.toggle": "Mod+Meta+KeyP" }]);
  assert.deepStrictEqual(S.normalizeKeys(doc({ "cue.loop": "Meta+KeyL" }), "darwin").data.prefs.keys, { $v: 2, "cue.loop": "Mod+KeyL" });
  assert.deepStrictEqual(S.normalizeKeys(doc({ "cue.loop": "Ctrl+KeyL" }), "linux").data.prefs.keys, { $v: 2, "cue.loop": "Mod+KeyL" });
  assert.strictEqual(S.normalizeKeys(doc({ "cue.loop": "Ctrl+KeyL" }), null).keys_ok, false, "a writer nobody knows: wait");
  const two = doc({ $v: 2, "cue.loop": "Mod+KeyL" });
  assert.deepStrictEqual(S.normalizeKeys(two, null), { data: two, keys_ok: true }, "format 2 as it is");
  assert.strictEqual(S.normalizeKeys(doc({ $v: 3, "cue.loop": "Hyper+KeyL" }), "darwin").keys_ok, false, "a newer format is carried, not read");
  assert.strictEqual(S.normalizeKeys({ settings: {} }, null).keys_ok, true, "no shortcuts at all");
  assert.throws(() => S.validateDoc(DOC.settings, doc({ $v: 0 })), (e) => e.code === "sync_invalid");
  assert.throws(() => S.validateDoc(DOC.settings, doc({ $v: "2" })), (e) => e.code === "sync_invalid");
});
test("shortcut sets: format 2 here takes the document's keys as they are; a set without \"$v\" is made format 2 with this platform", () => {
  const st = core.withDefaults({});
  const ctx = { platform: "linux", roots: [], aliases: new S.Aliases("linux"), includePrivateLinks: false, info: () => null };
  const remoteOf = (local) => { const r = clone(local); r.prefs.keys = { $v: 2, "cue.loop": "Mod+Shift+KeyJ", "play.toggle": "Mod+KeyP" }; return r; };
  // format 2 here: carried untouched both ways
  const p2 = { keys: { $v: 2, "cue.loop": "Mod+KeyL" } };
  const e2 = S.encodeAll(st, p2, ctx);
  assert.deepStrictEqual(e2.docs.get(DOC.settings).prefs.keys, { $v: 2, "cue.loop": "Mod+KeyL" });
  const l2 = e2.docs.get(DOC.settings);
  const r2 = S.reconcileDoc({ doc: DOC.settings, st, prefs: p2, base: clone(l2), local: clone(l2), remote: remoteOf(l2),
    env: { ...ctx, resolved: new Map(), origins: e2.origins, keysLocal: 2, keysOk: true } });
  assert.deepStrictEqual(r2.apply.prefs.keys, { $v: 2, "cue.loop": "Mod+Shift+KeyJ", "play.toggle": "Mod+KeyP" });
  assert.strictEqual(r2.publish, null);
  // no set yet: it starts format 2
  const r0 = S.reconcileDoc({ doc: DOC.settings, st, prefs: {}, base: { prefs: {} }, local: { prefs: {} }, remote: remoteOf({ prefs: {} }),
    env: { ...ctx, resolved: new Map(), keysLocal: null, keysOk: true } });
  assert.deepStrictEqual(r0.apply.prefs.keys, { $v: 2, "cue.loop": "Mod+Shift+KeyJ", "play.toggle": "Mod+KeyP" });
  // a set without "$v" here (saved before Mod, not rewritten at start): read as THIS platform
  // pressed it (shortcuts.migrateKeys), the shared keys go in as they are
  const p1 = { keys: { "cue.loop": "Ctrl+KeyL", "cue.tap": "Ctrl+Alt+KeyT" } };
  const e1 = S.encodeAll(st, p1, ctx);
  assert.deepStrictEqual(e1.docs.get(DOC.settings).prefs.keys, { $v: 2, "cue.loop": "Mod+KeyL", "cue.tap": "Mod+Alt+KeyT" }, "the documents hold format 2");
  const l1 = e1.docs.get(DOC.settings);
  const rem1 = clone(l1); rem1.prefs.keys = { ...l1.prefs.keys, "cue.loop": "Mod+Shift+KeyJ", "play.toggle": "Mod+KeyP" };
  const r1 = S.reconcileDoc({ doc: DOC.settings, st, prefs: p1, base: clone(l1), local: clone(l1), remote: rem1,
    env: { ...ctx, resolved: new Map(), origins: e1.origins, keysLocal: null, keysOk: true } });
  assert.deepStrictEqual(r1.apply.prefs.keys, { $v: 2, "cue.loop": "Mod+Shift+KeyJ", "cue.tap": "Mod+Alt+KeyT", "play.toggle": "Mod+KeyP" });
  // a set of a newer format here (a newer DJ HQ wrote it): no shared key goes into it
  const p3 = { keys: { $v: 3, "cue.loop": "Hyper+KeyL" } };
  const r3 = S.reconcileDoc({ doc: DOC.settings, st, prefs: p3, base: clone(l2), local: clone(l2), remote: remoteOf(l2),
    env: { ...ctx, resolved: new Map(), origins: e2.origins, keysLocal: 3, keysOk: true } });
  assert.ok(!r3.apply.prefs || r3.apply.prefs.keys === undefined, JSON.stringify(r3.apply.prefs));
  // the document's shortcuts can't be read yet (keys_ok false): none applied, none lost
  const rw = S.reconcileDoc({ doc: DOC.settings, st, prefs: p1, base: clone(l1), local: clone(l1), remote: remoteOf(l1),
    env: { ...ctx, resolved: new Map(), origins: e1.origins, keysLocal: null, keysOk: false } });
  assert.ok(!rw.apply.prefs || rw.apply.prefs.keys === undefined, JSON.stringify(rw.apply.prefs));
  assert.strictEqual(rw.publish, null, "nothing of them is overwritten");
});
test("moves: what was recorded under a key the journal moved goes with the file, also where nobody sees it; a computer the move hasn't reached keeps what it has", () => {
  // the end of each key's moves; one moved back isn't away
  assert.deepStrictEqual([...S.movedAway([{ from: "a", to: "b" }, { from: "b", to: "c" }])], [["a", "c"], ["b", "c"]]);
  assert.deepStrictEqual([...S.movedAway([{ from: "a", to: "b" }, { from: "b", to: "a" }])], [["b", "a"]]);
  const was = `@${R1}/In/Old Name.wav`, now = `@${R1}/In/New Name.wav`, moves = [{ from: was, to: now }];
  const cue = [{ kind: "hot", slot: 0, ms: 1000, out: null, comment: "" }];
  const A_DIR = "/Users/a/Drive/Music", B_DIR = "C:\\Users\\b\\Drive\\Music";
  const setup = () => {
    const A = machine("A", "darwin", { roots: [{ uid: R1, path: A_DIR, subfolders: true }],
      files: { [R1]: ["In/Old Name.wav", "In/Other.wav"] }, info: { [A_DIR + "/In/Old Name.wav"]: { size: 4e6, dur: 200 } },
      state: { libraries: [{ id: "lib1", uid: L1, dir: "", url: "https://soundcloud.com/dj/sets/one", playlist: pl("one", [1, 2]), snap_at: 1000 }], active: "lib1",
               rejected: { "2": [A_DIR + "/In/Old Name.wav"] }, cues: { [A_DIR + "/In/Old Name.wav"]: clone(cue) } } });
    const B = machine("B", "win32", { roots: [{ uid: R1, path: B_DIR, subfolders: true }],
      files: { [R1]: ["In/Old Name.wav", "In/Other.wav"] }, info: { [B_DIR + "\\In\\Old Name.wav"]: { size: 4e6, dur: 200 } },
      state: { libraries: [], settings: {} } });
    const C = machine("C", "linux", { roots: [], state: { libraries: [], settings: {} } });   // no music folder mapped
    const folder = new Map();
    syncRound(A, folder);
    for (const X of [B, C]) { const first = syncRound(X, folder); syncRound(X, folder, { resolutions: choose(first.conflicts, "remote") }); }
    assert.deepStrictEqual([B.st.cues[B_DIR + "\\In\\Old Name.wav"], B.st.rejected["2"]], [cue, [B_DIR + "\\In\\Old Name.wav"]]);
    // A renames the file in the cloud folder: its records follow (core), the journal says so
    A.files[R1] = ["In/New Name.wav", "In/Other.wav"];
    A.info[A_DIR + "/In/New Name.wav"] = A.info[A_DIR + "/In/Old Name.wav"];
    A.st.cues = { [A_DIR + "/In/New Name.wav"]: clone(cue) };
    A.st.rejected = { "2": [A_DIR + "/In/New Name.wav"] };
    return { A, B, C, folder };
  };
  const recs = (folder) => [!!folder.get(DOC.files).f[was]?.cues, !!folder.get(DOC.files).f[now]?.cues,
                            Object.keys(folder.get(DOC.tracks).t["2"].rejected).sort()];

  // without the journal the old key is one A can't see: it passes through (never deleted)
  { const { A, C, folder } = setup();
    syncRound(A, folder); syncRound(C, folder);
    assert.deepStrictEqual(recs(folder), [true, true, [now, was].sort()]); }

  // with it: the renaming computer leaves nothing under the old key
  { const { A, B, folder } = setup();
    assert.deepStrictEqual(syncRound(A, folder, { moves }).conflicts, []);
    assert.deepStrictEqual(recs(folder), [false, true, [now]]);
    // B: the drive hasn't renamed its file yet. What it has stays, nothing of it goes back out,
    // the next round finds the same (no churn)
    const bp = B_DIR + "\\In\\Old Name.wav";
    for (let i = 0; i < 2; i++) {
      const r = syncRound(B, folder, { moves });
      assert.deepStrictEqual([r.conflicts, r.published], [[], []], "round " + i);
      assert.deepStrictEqual([B.st.cues[bp], B.st.rejected["2"]], [cue, [bp]], "B keeps its marks while the move is on its way (round " + i + ")");
      assert.deepStrictEqual(recs(folder), [false, true, [now]]);
    }
    // the drive renames B's file and the music side takes B's records along (applyRemoteMoves)
    const bn = B_DIR + "\\In\\New Name.wav";
    B.files[R1] = ["In/New Name.wav", "In/Other.wav"];
    B.info[bn] = B.info[bp];
    B.st.cues = { [bn]: B.st.cues[bp] };
    B.st.rejected = { "2": [bn] };
    const r = syncRound(B, folder, { moves });
    assert.deepStrictEqual(r.conflicts, []);
    assert.deepStrictEqual([B.st.cues[bn], B.st.cues[bp], B.st.rejected["2"]], [cue, undefined, [bn]]);
    assert.deepStrictEqual(recs(folder), [false, true, [now]]);
    assert.ok(!folder.get(DOC.files).f[was], "not even its hint is left");
    const again = syncRound(B, folder, { moves });
    assert.deepStrictEqual([again.published, again.conflicts], [[], []], "B is stable");
    assert.deepStrictEqual([syncRound(A, folder, { moves }).published, syncRound(B, folder, { moves }).published], [[], []], "and so is A");
  }

  // a round of A before the move was in the journal passes the old key through (and a computer
  // that maps no folder carries it); A's next round leaves nothing of it, and nothing comes back
  { const { A, C, folder } = setup();
    syncRound(A, folder); syncRound(C, folder);
    assert.deepStrictEqual(recs(folder)[0], true);
    assert.deepStrictEqual(syncRound(A, folder, { moves }).conflicts, []);
    assert.deepStrictEqual(recs(folder), [false, true, [now]]);
    const r = syncRound(C, folder, { moves });
    assert.deepStrictEqual([r.conflicts, r.published], [[], []], "C brings nothing of it back");
    assert.deepStrictEqual(recs(folder), [false, true, [now]]); }
});
test("documents of wave 2: the moves journal, an addon's store; ids made safe", () => {
  assert.strictEqual(D.docKind(DOC.moves), "moves");
  assert.strictEqual(D.docKind("shared/addon-my-addon"), "addon");
  assert.strictEqual(D.docKind("shared/addon-My_Addon"), null);
  assert.strictEqual(D.docKind("shared/addon-"), null);
  assert.strictEqual(D.addonSid("My.Addon!"), "my-addon");
  assert.strictEqual(D.addonSid("../../x"), "x");
  assert.strictEqual(D.addonSid(""), "addon");
  assert.strictEqual(D.addonDoc("Pro Tools"), "shared/addon-pro-tools");
  assert.strictEqual(D.docOfFile("shared/addon-pro-tools.json"), "shared/addon-pro-tools");
  const mv = { m: { a1: { from: `@${R1}/a.mp3`, to: `@${R1}/b/a.mp3`, kind: "move", at: 1, machine: "m" } } };
  S.validateDoc(DOC.moves, mv);
  // the form is checked; an entry that isn't one is left out when read, never a reason to refuse the rest
  S.validateDoc(DOC.moves, { m: { a1: { ...mv.m.a1, to: `@${R1}/../x.mp3` }, a2: { ...mv.m.a1, at: "1" } } });
  assert.deepStrictEqual(S.movesList({ m: { a1: { ...mv.m.a1, to: `@${R1}/../x.mp3` }, a2: { ...mv.m.a1, at: "1" }, a3: mv.m.a1 } }), [mv.m.a1]);
  assert.throws(() => S.validateDoc(DOC.moves, { m: { "A/1": mv.m.a1 } }), (e) => e.code === "sync_invalid");
  assert.throws(() => S.validateDoc(DOC.moves, { m: { a1: "x" } }), (e) => e.code === "sync_invalid");
  assert.throws(() => S.validateDoc(DOC.moves, { m: [] }), (e) => e.code === "sync_invalid");
  assert.deepStrictEqual([...S.flatDoc(DOC.moves, mv).keys()], [M.keyOf(["m", "a1"])], "one record per move");
  S.validateDoc("shared/addon-x", { level: 3, list: [1, 2], nested: { a: "b" } });
  assert.deepStrictEqual([...S.flatDoc("shared/addon-x", { a: { b: 1 }, c: 2 }).keys()].sort(), [M.keyOf(["a"]), M.keyOf(["c"])], "one record per top-level key");
});
test("envelopes: the lineage names versions (not data: a value set back is another version); bad lists dropped, never refused", () => {
  const h = (c) => c.repeat(64);
  const e = D.makeEnvelope(DOC.settings, { a: 1 }, { rev: 2, writer: "m", parents: [h("a"), "nope", h("b")] });
  assert.deepStrictEqual(e.parents, [h("a"), h("b")]);
  const back = D.parseEnvelope(D.envelopeText(e));
  assert.deepStrictEqual(back.env.parents, [h("a"), h("b")]);
  assert.deepStrictEqual(D.parentsOf(back.env), [D.versionId(e), h("a"), h("b")]);
  assert.ok(!("parents" in D.makeEnvelope(DOC.settings, { a: 1 }, { rev: 1, writer: "m" })));
  const many = D.makeEnvelope(DOC.settings, { a: 1 }, { rev: 2, writer: "m", parents: Array.from({ length: 30 }, (_, i) => i.toString(16).padStart(64, "0")) });
  assert.strictEqual(many.parents.length, D.MAX_PARENTS);
  assert.strictEqual(D.parentsOf(many).length, D.MAX_PARENTS);
  const j = JSON.parse(D.envelopeText(e)); j.parents = ["zz"];
  const odd = D.parseEnvelope(JSON.stringify(j));
  assert.ok(odd.ok && !("parents" in odd.env), "a list that isn't one is left out");
  // the same data written again later is another version
  const t0 = new Date(1000), t1 = new Date(2000);
  const v1 = D.makeEnvelope(DOC.tracks, { t: { 1: { override: "have" } } }, { rev: 1, writer: "m1", now: t0 });
  const v3 = D.makeEnvelope(DOC.tracks, { t: { 1: { override: "have" } } }, { rev: 3, writer: "m2", now: t1 });
  assert.strictEqual(v1.sha256, v3.sha256);
  assert.notStrictEqual(D.versionId(v1), D.versionId(v3));
  assert.strictEqual(D.versionId(D.parseEnvelope(D.envelopeText(v1)).env), D.versionId(v1), "the same file is the same version");
});
test("Windows and macOS file systems: a document renamed by case only is put back; a copy beside it stays a copy", async () => {
  const man = D.newManifest({ machine: "m1" });
  for (const keepCase of [false, true]) {
    const f = hostFs({ "/c": dirE }, { caseless: true });
    await D.createFolder("/c/s", man, { fs: f });
    const env = D.makeEnvelope(DOC.settings, { a: 1 }, { rev: 1, writer: "m1" });
    assert.strictEqual((await D.writeDoc("/c/s", env, { fs: f })).state, "ok");
    await f.rename(path.join("/c/s", "shared", "settings.json"), path.join("/c/s", "shared", "Settings.json"));
    let l = await D.listFolder("/c/s", { fs: f });
    assert.deepStrictEqual([l.docs.map((d) => d.doc), l.copies.length, l.variants], [[], 0, [{ doc: DOC.settings, file: "shared/Settings.json" }]]);
    assert.strictEqual((await D.readDoc("/c/s", DOC.settings, { fs: f })).state, "ok", "a file system that ignores case reads it as itself");
    f.keepCase = keepCase;
    assert.strictEqual(await D.fixCase("/c/s", "shared/Settings.json", DOC.settings, { fs: f }), true);
    l = await D.listFolder("/c/s", { fs: f });
    assert.deepStrictEqual([l.docs.map((d) => d.doc), l.variants, l.copies.length], [[DOC.settings], [], 0], "keepCase " + keepCase);
    assert.ok((await f.readdir(path.join("/c/s", "shared"))).some((e) => e.name === "settings.json"));
  }
  // a file system that tells case apart: both names are there, the other one is a copy (said
  // outright: on Windows hostFs ignores case unless told, as NTFS does by default)
  const g = hostFs({ "/c": dirE }, { caseless: false });
  await D.createFolder("/c/s", man, { fs: g });
  const e1 = D.makeEnvelope(DOC.settings, { a: 1 }, { rev: 1, writer: "m1" }), e2 = D.makeEnvelope(DOC.settings, { a: 2 }, { rev: 1, writer: "m2" });
  await D.writeDoc("/c/s", e1, { fs: g });
  g.put(path.join("/c/s", "shared", "Settings.json"), { content: D.envelopeText(e2) });
  const l = await D.listFolder("/c/s", { fs: g });
  assert.deepStrictEqual([l.docs.map((d) => d.doc), l.copies.map((c) => c.file), l.variants], [[DOC.settings], ["shared/Settings.json"], []]);
  assert.strictEqual(await D.fixCase("/c/s", "shared/Settings.json", DOC.settings, { fs: g }), false, "never over the document");
});
test("a sync folder that went away is never made again by a write; a held file is renamed again (EPERM, EACCES)", async () => {
  const f = hostFs({ "/c": dirE });
  const env = D.makeEnvelope(DOC.settings, { a: 1 }, { rev: 1, writer: "m1" });
  const w = await D.writeDoc("/c/s", env, { fs: f });
  assert.deepStrictEqual([w.state, w.code], ["error", "sync_folder_missing"]);
  assert.ok(![...f.m.values()].some((e) => /[\\/]s$/.test(e.name)), "no folder made");
  await D.createFolder("/c/s", D.newManifest({ machine: "m1" }), { fs: f });
  for (const code of ["EPERM", "EACCES", "EBUSY"]) {
    f.failRename = 1; f.failRenameCode = code;
    assert.strictEqual((await D.writeDoc("/c/s", D.makeEnvelope(DOC.files, { f: {} }, { rev: 1, writer: code }), { fs: f })).state, "ok", code);
  }
});
test("an addon's shared store: plain JSON in its own file, merged per key, told of changes, limited", () => {
  const A = require("../dist/syncaddon");
  const dir = tmpDir("addon");
  let dirty = 0;
  A.onDirty(() => dirty++);
  const st = A.sharedStore("My Addon", path.join(dir, "shared.json"));
  st.set(JSON.parse('{"a": 1, "b": {"c": [1, 2]}, "__proto__": {"x": 1}}'));
  assert.deepStrictEqual(st.get(), { a: 1, b: { c: [1, 2] } });
  assert.strictEqual(({}).x, undefined);
  st.set({ a: undefined, d: new Date(0) });
  assert.deepStrictEqual(st.get(), { b: { c: [1, 2] }, d: "1970-01-01T00:00:00.000Z" });
  assert.strictEqual(dirty, 2);
  assert.strictEqual(A.sharedStore("my-addon", "/elsewhere").get().b.c[1], 2, "one store per addon id");
  const synced = A.stores().find((x) => x.sid === "my-addon");
  let told = null;
  const off = st.onChange((d) => { told = d; });
  synced.replace({ z: true });
  assert.deepStrictEqual([st.get(), told], [{ z: true }, { z: true }]);
  off();
  synced.replace({ y: 1 });
  assert.deepStrictEqual(told, { z: true }, "stopped listening");
  assert.throws(() => st.set({ big: "x".repeat(A.MAX_SHARED_BYTES) }), (e) => e.code === "shared_too_big");
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, "shared.json"), "utf8")), { y: 1 });
  A.onDirty(null);
});
test("the orchestrator while sync is off: nothing published, state off", () => {
  const sync = require("../dist/sync");
  assert.strictEqual(sync.publishMoves([["/a/x.mp3", "/a/y.mp3"]]), 0);
  assert.strictEqual(sync.syncFolder(), null);
  assert.strictEqual(sync.syncState(), "off");
  assert.deepStrictEqual(sync.readMoves(), []);
  const e = sync.lockedError({ machine_name: "Laptop", op: "move", since: "2026-12-05T10:00:00Z" });
  assert.deepStrictEqual([e.code, e.status, e.body], ["sync_locked", 423, { machine_name: "Laptop", op: "move", since: "2026-12-05T10:00:00Z" }]);
});

test("the moves journal: the music side's entries, checked as anything from the folder; the newest 500 of 30 days, each once", () => {
  const k = (rel) => `@${R1}/${rel}`;
  const e = (n, o = {}) => ({ from: k(`a${n}.mp3`), to: k(`b${n}.mp3`), kind: "rename", at: n, machine: "m1", ...o });
  assert.deepStrictEqual(S.cleanMoveEntry(e(1, { size: 10 })), e(1, { size: 10 }));
  assert.deepStrictEqual(S.cleanMoveEntry(e(1, { size: -1, extra: true })), e(1), "a size that isn't one and unknown fields go");
  for (const bad of [e(1, { kind: "copy" }), e(1, { to: k("a1.mp3") }), e(1, { from: `@${R1}` }), e(1, { to: k("x/../../etc/passwd") }),
                     e(1, { from: "/abs/path.mp3" }), e(1, { at: Infinity }), e(1, { machine: "" }), e(1, { machine: "x".repeat(65) }),
                     e(1, { to: k("Café.mp3") }), e(1, { to: "@" + R1 + "\\a.mp3" }), null, "x"])
    assert.strictEqual(S.cleanMoveEntry(bad), null, JSON.stringify(bad));
  const now = 40 * 86400000;
  const old = e(1), mid = e(now - 29 * 86400000), newest = e(now - 1000);
  assert.deepStrictEqual(S.appendMoveEntries([newest, old, { junk: 1 }], [mid, mid], { now }), [mid, newest], "too old and twice: gone; oldest first");
  const many = Array.from({ length: 510 }, (_, i) => e(now - 600 + i));
  const kept = S.appendMoveEntries(many, [], { now });
  assert.deepStrictEqual([kept.length, kept[0].at, kept[499].at], [500, now - 590, now - 91]);
  // the same time: an order every computer agrees on
  const t1 = e(5, { from: k("z.mp3") }), t2 = e(5, { from: k("y.mp3") });
  assert.deepStrictEqual(S.appendMoveEntries([t1, t2], [], { now: 10 }), S.appendMoveEntries([t2, t1], [], { now: 10 }));
  // the document: one record per entry, under an id every computer computes the same
  const doc = S.movesDoc([old, newest]);
  assert.deepStrictEqual(Object.keys(doc.m).sort(), [S.moveRecordId(old), S.moveRecordId(newest)].sort());
  assert.ok(Object.keys(doc.m).every((id) => /^[0-9a-f]{32}$/.test(id)));
  S.validateDoc(DOC.moves, doc);
  assert.deepStrictEqual(S.movesList(doc), [old, newest]);
  assert.notStrictEqual(S.moveRecordId(e(1)), S.moveRecordId(e(1, { machine: "m2" })));
});
test("the sync folder's locks/ (the music side's leases) and its claims are never documents, copies or unknown files", async () => {
  const f = hostFs({ "/c": dirE });
  await D.createFolder("/c/s", D.newManifest({ machine: "m1" }), { fs: f });
  const claim = JSON.stringify({ kind: "djhq-lease", v: 1, root_uid: R1, machine: "m1", name: "Studio", op: "tags", since: 1, expires: 2 });
  f.put(path.join("/c/s", "locks", `${R1}.m1.json`), { content: claim });
  f.put(path.join("/c/s", "locks", `${R1}.m1 (1).json`), { content: claim });
  await D.writeDoc("/c/s", D.makeEnvelope(DOC.moves, S.movesDoc([]), { rev: 1, writer: "m1" }), { fs: f });
  const l = await D.listFolder("/c/s", { fs: f });
  assert.deepStrictEqual([l.docs.map((d) => d.doc), l.copies, l.unknown, l.unreadable, l.variants], [[DOC.moves], [], [], [], []]);
});
test("the music side wired in (a fake): told of sync on and off, moves out through the journal, other computers' moves handed over before files.json is merged, its leases in the status", async () => {
  const sync = require("../dist/sync");
  core.shutdown();
  const data = tmpDir("engine-data"), cloud = tmpDir("engine-cloud");
  const root = path.join(cloud, "Music", "Techno");
  fs.mkdirSync(root, { recursive: true });
  const envBefore = process.env.DJHQ_CLOUD_ROOTS;
  process.env.DJHQ_CLOUD_ROOTS = JSON.stringify([{ provider: "gdrive", path: cloud, label: "My Drive" }]);
  try {
    core.init(data, false);
    await core.collectionOp({ op: "add_root", dir: root });
    const R = core.STATE.collection.roots.find((r) => r.path === root).uid;
    const k = (rel) => `@${R}/${rel}`, at = (rel) => path.join(root, ...rel.split("/"));
    core.STATE.no_sc = { ["x:" + at("x.mp3")]: { at: 1 } };   // "not on SoundCloud", per file
    core.saveState();
    sync.init({ dataDir: data, packaged: false, enqueue: (fn) => fn() });

    const calls = [];
    const OTHER = U.newMachineUuid();
    const fake = {
      setSyncProvider: (p) => calls.push(["provider", p ? p.syncFolder() : "null"]),
      locksStatus: async () => [{ root_uid: R, label: "Techno", machine: OTHER, machine_name: "Laptop", op: "tags", since: 5, expires: 9, self: false }],
      cloudOnlyCounts: () => ({ [R]: 3 }),
      applyRemoteMoves: (entries, o) => {
        calls.push(["apply", entries.map((x) => `${x.from}>${x.to}`), entries.map((x) => o.resolve(x.to))]);
        // what the music side does: the live state's records follow (and it saves)
        for (const x of entries) {
          const from = "x:" + o.resolve(x.from), to = "x:" + o.resolve(x.to);
          if (core.STATE.no_sc[from]) { core.STATE.no_sc[to] = core.STATE.no_sc[from]; delete core.STATE.no_sc[from]; }
        }
        core.saveState();
        return { applied: entries.length, deferred: 0, skipped: 0 };
      },
      releaseAll: async () => { calls.push(["release"]); },
      flushMoves: () => { calls.push(["flush"]); },
    };
    sync.setMusicHooks(fake, { appendMoves: (l, a) => S.appendMoveEntries(l, a, { max: 3 }), cleanMove: (x) => x });
    assert.deepStrictEqual(calls, [["provider", null]], "told at once: sync is off");
    assert.strictEqual(sync.publishMoves([{ from: k("x.mp3"), to: k("y.mp3"), kind: "rename", at: 1, machine: "m" }]), 0, "off: nothing");

    const on = await sync.enable({ folder: cloud, scope: { settings: true, playlists: true, files: true } });
    const dir = path.join(cloud, "DJ HQ Sync");
    assert.strictEqual(on.enabled, true);
    assert.deepStrictEqual(calls.filter((c) => c[0] === "provider").map((c) => c[1]), [null, dir]);
    assert.strictEqual(sync.syncFolder(), dir);
    assert.ok(sync.machineNames().includes(sync.machineInfo().name));

    // moves made here: the music side's entries (its machine id is this computer's), and old / new paths
    const me = sync.machineInfo().id;
    assert.strictEqual(sync.publishMoves([{ from: k("o.mp3"), to: k("p.mp3"), kind: "rename", at: 100, machine: me }]), 1, "taken…");
    assert.deepStrictEqual(sync.readMoves(), [], "…and gone: older than 30 days");
    assert.strictEqual(sync.publishMoves([{ from: k("p.mp3"), to: k("q.mp3"), kind: "rename", at: Date.now() - 1000, machine: "someone", size: 7 }]), 1);
    assert.strictEqual(sync.publishMoves([[at("q.mp3"), at("sub/q.mp3")], [at("q.mp3"), "/elsewhere/q.mp3"], { from: k("a.mp3"), to: k("../a.mp3"), kind: "move", at: 1, machine: me }]), 1);
    const mine = sync.readMoves();
    assert.deepStrictEqual(mine.map((x) => [x.from, x.to, x.kind, x.machine]),
      [[k("p.mp3"), k("q.mp3"), "rename", me], [k("q.mp3"), k("sub/q.mp3"), "move", me]]);
    assert.strictEqual(mine[0].size, 7);
    await sync.now();
    assert.ok(calls.some((c) => c[0] === "flush"), "the music side's waiting moves go first");
    const folderMoves = async () => S.movesList((await D.readDoc(dir, DOC.moves)).env.data);
    assert.deepStrictEqual(await folderMoves(), mine);
    assert.ok(!calls.some((c) => c[0] === "apply"), "nothing of the others' yet");

    // another computer renamed x.mp3 to y.mp3 (its records followed there too) and changed a
    // setting: one round brings all of it
    const theirMove = { from: k("x.mp3"), to: k("y.mp3"), kind: "rename", at: Date.now(), machine: OTHER, size: 1234 };
    const next = async (doc, edit) => {
      const r = await D.readDoc(dir, doc);
      const env = D.makeEnvelope(doc, edit(clone(r.env.data)), { rev: r.env.rev + 1, writer: OTHER, parents: D.parentsOf(r.env) });
      assert.strictEqual((await D.writeDoc(dir, env)).state, "ok");
    };
    await next(DOC.moves, (d) => S.movesDoc([...S.movesList(d), theirMove]));
    await next(DOC.files, (d) => { d.f[k("y.mp3")] = d.f[k("x.mp3")]; delete d.f[k("x.mp3")]; return d; });
    const fmt = core.STATE.settings?.key_format === "musical" ? "openkey" : "musical";
    await next(DOC.settings, (d) => { d.settings = { ...(d.settings || {}), key_format: fmt }; return d; });
    await sync.now();
    const applies = calls.filter((c) => c[0] === "apply");
    assert.deepStrictEqual(applies, [["apply", [`${k("x.mp3")}>${k("y.mp3")}`], [at("y.mp3")]]], "only the other computer's entry");
    assert.strictEqual(core.STATE.settings.key_format, fmt, "the setting came in");
    assert.deepStrictEqual(Object.keys(core.STATE.no_sc), ["x:" + at("y.mp3")], "the records followed the move and stayed (the merge's copy is made after)");
    const files = (await D.readDoc(dir, DOC.files)).env.data;
    assert.deepStrictEqual(Object.keys(files.f), [k("y.mp3")], "files.json has them under the new name");
    await sync.now();
    assert.strictEqual(calls.filter((c) => c[0] === "apply").length, 1, "handed over once");

    // the journal's rules are the music side's when it gives them (here: 3 entries at most)
    sync.publishMoves([1, 2, 3].map((n) => ({ from: k(`m${n}.mp3`), to: k(`n${n}.mp3`), kind: "rename", at: Date.now() + n, machine: me })));
    assert.deepStrictEqual(sync.readMoves().map((x) => x.from), [k("m1.mp3"), k("m2.mp3"), k("m3.mp3")]);
    await sync.now();
    assert.deepStrictEqual((await folderMoves()).map((x) => x.from), [k("m1.mp3"), k("m2.mp3"), k("m3.mp3")]);

    // the status: the leases and the files only in the cloud
    const st = await sync.status();
    assert.deepStrictEqual([st.locks.map((l) => [l.machine_name, l.op]), st.cloud_only], [[["Laptop", "tags"]], { [R]: 3 }]);

    // off: the leases go (while the folder is there), and the music side hears it
    await sync.disable({ remove: "none" });
    const rel = calls.findIndex((c) => c[0] === "release");
    assert.ok(rel > 0, "released");
    assert.deepStrictEqual(calls.filter((c) => c[0] === "provider").map((c) => c[1]), [null, dir, null]);
    assert.strictEqual(sync.syncFolder(), null);
    assert.deepStrictEqual((await sync.status()).locks, []);
    sync.setMusicHooks(null);
    assert.deepStrictEqual(calls[calls.length - 1], ["provider", "null"], "unwired: told so");
  } finally {
    if (envBefore === undefined) delete process.env.DJHQ_CLOUD_ROOTS; else process.env.DJHQ_CLOUD_ROOTS = envBefore;
    try { sync.stop(); } catch {}
  }
});

// ---------------- the lineage: which base a version of the folder is merged against ----------------
// One engine in this process (this computer, "A"); the other computers are envelopes written
// into the folder by hand. A "replica" is what this computer's cloud client shows while it is
// offline: A writes on, the other computer's version arrives later (A's own becomes a copy).

/** this computer with a fresh data folder and a cloud folder; knobs (DJHQ_SYNC_*) for this engine only */
async function lineageEngine(name, overrides, knobs = {}) {
  const sync = require("../dist/sync");
  try { sync.stop(); } catch {}
  core.shutdown();
  const data = tmpDir(name + "-data"), cloud = tmpDir(name + "-cloud");
  const saved = {};
  // (no rounds of its own meanwhile: the folder watcher's and the poll's are hours away)
  const env = { DJHQ_CLOUD_ROOTS: JSON.stringify([{ provider: "dropbox", path: cloud, label: "Dropbox" }]), DJHQ_SYNC_COPY_GRACE_MS: "0",
                DJHQ_SYNC_WATCH_MS: "3600000", DJHQ_SYNC_POLL_MS: "3600000", DJHQ_SYNC_DEBOUNCE_MS: "3600000", DJHQ_SYNC_MAX_WAIT_MS: "3600000", ...knobs };
  for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
  core.init(data, false);
  core.STATE.overrides = { ...overrides };
  core.saveState();
  sync.init({ dataDir: data, packaged: false, enqueue: (fn) => fn() });
  const restore = () => { try { sync.stop(); } catch {} for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  return { sync, data, cloud, dir: path.join(cloud, "DJ HQ Sync"), restore };
}
const setOverride = (id, v) => { core.STATE.overrides = { ...core.STATE.overrides, [id]: v }; core.saveState(); };
const tracksOf = async (dir) => (await D.readDoc(dir, DOC.tracks)).env;
/** another computer's machine document, saying which version of each document it synced last */
async function otherMachine(dir, id, synced, name = "Laptop") {
  const data = { name, platform: "linux", app_version: "9.9.9", last_seen: new Date().toISOString(), roots: {}, capabilities: {}, synced };
  S.validateDoc(D.machineDoc(id), data);
  const was = await D.readDoc(dir, D.machineDoc(id));
  assert.strictEqual((await D.writeDoc(dir, D.makeEnvelope(D.machineDoc(id), data, { rev: was.state === "ok" ? was.env.rev + 1 : 1, writer: id }))).state, "ok");
}
/** the other computer's version wins in the cloud: this computer's own becomes a conflicted copy */
function loseTo(dir, env, copyName) {
  fs.renameSync(path.join(dir, "shared", "tracks.json"), path.join(dir, "shared", copyName));
  return D.writeDoc(dir, env);
}
const copiesIn = (dir) => fs.readdirSync(path.join(dir, "shared")).filter((f) => /conflicted|\(\d\)/.test(f));

test("originals after conversion (the engine): with sync on, a \"delete\" from before goes back to keeping once, with a notice, and the next conversion keeps the original", async () => {
  const E = await lineageEngine("originals-own", {});
  try {
    const notices = require("../dist/notices");
    const told = () => notices.list().items.filter((n) => n.kind === "originals_local");
    /** as an older version left it: a value without the mark */
    const before = (originals) => { const s = core.STATE.settings; s.originals = originals; delete s.originals_local; core.saveState(); };
    const start = () => { E.sync.stop(); restart(E); };
    const now = () => [core.STATE.settings.originals, core.STATE.settings.originals_local, told().length];
    // sync off: the value stays, only the mark is saved
    before("delete");
    start();
    assert.deepStrictEqual(now(), ["delete", true, 0]);
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: false, files: false }, private_links: "declined" });
    await E.sync.now();
    before("trash");
    start();
    assert.deepStrictEqual(now(), ["keep", true, 1]);
    assert.strictEqual(told()[0].tone, "warn");
    start();
    assert.deepStrictEqual(now(), ["keep", true, 1], "said once");
    // chosen here afterwards: it stays
    core.saveSettings({ originals: "delete" });
    start();
    assert.deepStrictEqual(now(), ["delete", true, 1]);
    before("delete");
    start();
    assert.deepStrictEqual(now(), ["keep", true, 2]);
    const music = tmpDir("originals-own-music"), a = path.join(music, "a.wav");
    const orig = tune(a, 2, 16, { d: 2 });
    await core.collectionOp({ op: "add_root", dir: music });
    core.STATE.libraries = [ownLib("lib1", L1, TWO, pl("two", [1]))];
    core.STATE.active = "lib1";
    core.STATE.assigned["1"] = a;
    core.STATE.settings.aiff_auto = true;
    core.saveState();
    core.claimTagRun("aiff", "originals-own");
    assert.deepStrictEqual((await core.aiffAll()).aiff_report.errors, []);
    assert.ok(!fs.existsSync(a));
    const kept = path.join(E.data, "originals", "lib1", "@" + core.STATE.collection.roots[0].id, "a.wav");
    assert.ok(fs.readFileSync(kept).equals(orig), "the original is in the backups");
  } finally { E.restore(); }
});

test("lineage: a version of the folder that names no version this computer knows is merged two-way: nothing deleted, nothing undone", async () => {
  const E = await lineageEngine("two-way", { 1001: "have", 1002: "missing", 1003: "have" });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    await E.sync.now();
    // another computer wrote tracks.json afresh (no parents: it joined while the file wasn't on its disk)
    const B = U.newMachineUuid();
    assert.strictEqual((await D.writeDoc(E.dir, D.makeEnvelope(DOC.tracks, { t: { 1003: { override: "missing" }, 2001: { override: "have" } } }, { rev: 1, writer: B }))).state, "ok");
    await E.sync.now();
    assert.deepStrictEqual(core.STATE.overrides, { 1001: "have", 1002: "missing", 1003: "have", 2001: "have" }, "one-sided records kept on both sides");
    const st = await E.sync.status();
    assert.deepStrictEqual([st.state, st.conflicts], ["conflicts", 1], "the value both have, differently: asked");
    const item = E.sync.conflicts().items[0];
    assert.deepStrictEqual([item.key, item.local.value, item.remote.value], [JSON.stringify(["t", "1003", "override"]), "have", "missing"]);
    const t = (await tracksOf(E.dir)).data.t;
    assert.deepStrictEqual(Object.keys(t).sort(), ["1001", "1002", "1003", "2001"], "the folder has them all again");
    assert.strictEqual(t[1003].override, "missing", "the conflict waits: the folder keeps its value");
    E.sync.resolve({ items: [{ id: item.id, pick: "local" }] });
    await E.sync.now();
    assert.strictEqual((await tracksOf(E.dir)).data.t[1003].override, "have");
    assert.strictEqual((await E.sync.status()).conflicts, 0);
  } finally { E.restore(); }
});

test("same playlist (the engine): what was asked about a joined playlist's document goes with the join, and a backup is made for it however new the last one", async () => {
  const E = await lineageEngine("join-same", {});
  try {
    const two = "https://soundcloud.com/dj/sets/two";
    core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1, 2])), ownLib("lib2", HIGH, two, pl("two", [3]))];
    core.STATE.active = "lib2";
    core.saveState();
    await E.sync.enable({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "declined" });
    await E.sync.now();
    const backups = () => { try { return fs.readdirSync(path.join(E.data, "backups")).filter((f) => f.endsWith("-before-sync.djhq.db")).length; } catch { return 0; } };
    // another computer wrote the second playlist's document afresh: the link spelled otherwise (asked), a seen mark (applied: a backup)
    const O = U.newMachineUuid();
    assert.strictEqual((await D.writeDoc(E.dir, D.makeEnvelope(D.playlistDoc(HIGH),
      { url: "https://soundcloud.com/DJ/sets/Two", snapshot: { at: 900, playlist: plDoc("two", [3]) }, seen_mark: 5 }, { rev: 5, writer: O }))).state, "ok");
    await E.sync.now();
    assert.deepStrictEqual([(await E.sync.status()).conflicts, E.sync.conflicts().items[0].key, backups()], [1, JSON.stringify(["url"]), 1]);
    // the first playlist's link changed to the second one's: joined once the folder says so too
    Object.assign(core.STATE.libraries[0], { url: two, playlist: pl("two", [3]), snap_at: 1000 });
    core.saveState();
    await E.sync.now();
    assert.deepStrictEqual([core.STATE.libraries.length, backups()], [2, 1]);
    await E.sync.now();
    assert.deepStrictEqual(core.STATE.libraries.map((l) => [l.id, l.uid, l.former_ids]), [["lib1", LOW, ["lib2"]]]);
    assert.deepStrictEqual([core.STATE.active, (await E.sync.status()).conflicts, E.sync.conflicts().items, backups()], ["lib1", 0, [], 2]);
    assert.deepStrictEqual(Object.keys((await D.readDoc(E.dir, DOC.collection)).env.data.playlists), [LOW]);
  } finally { E.restore(); }
});

test("private links switched off (the engine): this computer's secret leaves the document of a playlist joined into another, too", async () => {
  const E = await lineageEngine("unshare-joined", {});
  try {
    const bare = "https://soundcloud.com/dj/sets/two", two = bare + "/s-Secret1";
    core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1, 2])), ownLib("lib2", HIGH, two, pl("two", [3]))];
    core.STATE.active = "lib1";
    core.saveState();
    await E.sync.enable({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "accepted" });
    await E.sync.now();
    Object.assign(core.STATE.libraries[0], { url: two, playlist: pl("two", [3]), snap_at: 1000 });
    core.saveState();
    await E.sync.now();
    await E.sync.now();
    const doc = async (u) => (await D.readDoc(E.dir, D.playlistDoc(u))).env.data;
    assert.deepStrictEqual([core.STATE.libraries.map((l) => l.uid), (await doc(LOW)).url, (await doc(HIGH)).url], [[LOW], two, two]);
    await E.sync.privateLinks({ accept: false });
    await E.sync.now();
    await E.sync.now();
    assert.deepStrictEqual([(await doc(LOW)).url, (await doc(HIGH)).url], [bare, bare]);
    assert.ok(!JSON.stringify([await doc(LOW), await doc(HIGH)]).includes("s-Secret1"));
    assert.strictEqual(core.STATE.libraries[0].url, two, "this computer keeps its link");
  } finally { E.restore(); }
});

test("private links switched off (the engine): the short link inside a removed playlist's snapshot leaves the folder, and the document is written once", async () => {
  const E = await lineageEngine("unshare-removed", {});
  try {
    const short = "https://on.soundcloud.com/TestShort";
    core.STATE.libraries = [ownLib("lib1", LOW, short, { ...pl("one", [1, 2]), url: short }), ownLib("lib2", HIGH, "https://soundcloud.com/dj/sets/two", pl("two", [3]))];
    core.STATE.active = "lib2";
    core.saveState();
    await E.sync.enable({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "accepted" });
    await E.sync.now();
    const env = async () => (await D.readDoc(E.dir, D.playlistDoc(LOW))).env;
    assert.deepStrictEqual([(await env()).data.url, (await env()).data.snapshot.playlist.url], [short, short], "shared");
    await core.libraryOp({ op: "remove", id: "lib1" });
    await E.sync.now();
    await E.sync.privateLinks({ accept: false });
    await E.sync.now();
    const first = await env();
    assert.ok(!JSON.stringify(first).includes("TestShort"), "gone from the folder");
    await E.sync.now();
    await E.sync.now();
    assert.strictEqual((await env()).rev, first.rev, "not written again");
  } finally { E.restore(); }
});

/** an engine that holds one playlist under LOW and HIGH (as an older build left it), the document of
 *  LOW not downloaded here; `prior`: that document's envelope */
async function notHereYet(name, knobs) {
  const E = await lineageEngine(name, {}, knobs);
  core.STATE.libraries = [ownLib("lib1", LOW, ONE, pl("one", [1, 2])), ownLib("lib2", HIGH, ONE, pl("one", [1, 2]))];
  core.STATE.active = "lib1";
  core.saveState();
  const real = S.joinSame;
  S.joinSame = () => ({ uids: new Map(), adopted: new Set(), joined: new Map(), took: new Map() });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "declined" });
    await E.sync.now();
  } finally { S.joinSame = real; }
  const prior = (await D.readDoc(E.dir, D.playlistDoc(LOW))).env;
  fs.unlinkSync(path.join(E.dir, "shared", "playlists", LOW + ".json"));
  await E.sync.now();
  return { ...E, prior, index: async () => Object.keys((await D.readDoc(E.dir, DOC.collection)).env.data.playlists).sort() };
}

test("same playlist (the engine): not joined while a document of the two isn't here yet: the link it brings may be another one's", async () => {
  const E = await notHereYet("wait-changed");
  try {
    assert.deepStrictEqual([await E.index(), core.STATE.libraries.length], [[LOW, HIGH], 2], "both wait");
    const url = "https://soundcloud.com/dj/sets/replacement";
    const changed = { ...E.prior.data, url, snapshot: { at: 9999, playlist: plDoc("replacement", [7, 8]) } };
    assert.strictEqual((await D.writeDoc(E.dir, D.makeEnvelope(D.playlistDoc(LOW), changed,
      { rev: E.prior.rev + 1, writer: U.newMachineUuid(), parents: [D.versionId(E.prior)] }))).state, "ok");
    await E.sync.now();
    await E.sync.now();
    assert.deepStrictEqual(await E.index(), [LOW, HIGH]);
    assert.deepStrictEqual(core.STATE.libraries.map((l) => [l.uid, l.url]), [[LOW, url], [HIGH, ONE]]);
  } finally { E.restore(); }
});

test("same playlist (the engine): joined once the document that wasn't here comes as it was", async () => {
  const E = await notHereYet("wait-same");
  try {
    assert.strictEqual((await D.writeDoc(E.dir, E.prior)).state, "ok");
    await E.sync.now();
    await E.sync.now();
    assert.deepStrictEqual([await E.index(), core.STATE.libraries.map((l) => l.uid)], [[LOW], [LOW]]);
  } finally { E.restore(); }
});

test("same playlist (the engine): a document this computer wrote itself, as the real one didn't come in time, joins nothing until another computer confirms it", async () => {
  const doc = D.playlistDoc(LOW);
  for (const how of ["changed", "confirmed", "from scratch"]) {
    const E = await notHereYet("grace-" + how.replace(" ", "-"), { DJHQ_SYNC_GRACE_MS: "0" });   // (the document is written again at once)
    try {
      await otherMachine(E.dir, U.newMachineUuid(), {});   // (a folder with another computer in it)
      const here = async () => (await D.readDoc(E.dir, doc)).env;
      if (how === "from scratch") {
        // sync switched off and on again: nothing is remembered, and the document still isn't here
        const real = S.joinSame;
        S.joinSame = () => ({ uids: new Map(), adopted: new Set(), joined: new Map(), took: new Map() });
        try {
          await E.sync.disable({ remove: "none" });
          fs.unlinkSync(path.join(E.dir, "shared", "playlists", LOW + ".json"));
          await E.sync.joinApply({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "declined", bulk: "keep_local" });
        } finally { S.joinSame = real; }
      }
      assert.strictEqual((await here()).writer, E.sync.machineInfo().id, "written by this computer");
      await E.sync.now();
      await E.sync.now();
      // (after a restart too)
      E.sync.init({ dataDir: E.data, packaged: false, enqueue: (fn) => fn() });
      await E.sync.now();
      assert.deepStrictEqual([await E.index(), core.STATE.libraries.length], [[LOW, HIGH], 2], how + ": both wait");
      if (how === "confirmed") {
        await otherMachine(E.dir, U.newMachineUuid(), { [doc]: D.versionId(await here()) });
        await E.sync.now();
        await E.sync.now();
        assert.deepStrictEqual([await E.index(), core.STATE.libraries.map((l) => l.uid)], [[LOW], [LOW]], "joined");
        continue;
      }
      // the real one comes: another link
      const url = "https://soundcloud.com/dj/sets/replacement";
      assert.strictEqual((await D.writeDoc(E.dir, D.makeEnvelope(doc, { ...E.prior.data, url, snapshot: { at: 9999, playlist: plDoc("replacement", [7, 8]) } },
        { rev: E.prior.rev + 5, writer: U.newMachineUuid(), parents: [D.versionId(how === "changed" ? E.prior : await here())] }))).state, "ok");
      await E.sync.now();
      await E.sync.now();
      assert.deepStrictEqual(await E.index(), [LOW, HIGH]);
      assert.deepStrictEqual(core.STATE.libraries.map((l) => [l.uid, l.url]), [[LOW, url], [HIGH, ONE]]);
    } finally { E.restore(); }
  }
});

/** an engine that holds one playlist under LOW (lib1) and HIGH (lib2, with the link `high`), both
 *  synced and not joined (as an older build left it); `original()` keeps an original under HIGH's
 *  library id of a file of the collection and answers the file's path; `ids`: the two library ids */
async function syncedTwice(name, high = ONE, knobs = {}, ids = ["lib1", "lib2"]) {
  const E = await lineageEngine(name, {}, knobs);
  const music = tmpDir(name + "-music");
  await core.collectionOp({ op: "add_root", dir: music });
  core.STATE.libraries = [ownLib(ids[0], LOW, ONE, pl("one", [1, 2])), ownLib(ids[1], HIGH, high, pl("one", [1, 2]))];
  core.STATE.active = ids[0];
  core.saveState();
  const real = S.joinSame;
  S.joinSame = () => ({ uids: new Map(), adopted: new Set(), joined: new Map(), took: new Map() });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "declined" });
    await E.sync.now();
  } finally { S.joinSame = real; }
  const original = () => {
    const f = path.join(E.data, "originals", ids[1], "@" + core.STATE.collection.roots[0].id, "a.mp3");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, Buffer.alloc(3000, 1));
    fs.writeFileSync(path.join(music, "a.mp3"), Buffer.alloc(10, 2));
    return path.join(music, "a.mp3");
  };
  return { ...E, original, index: async () => Object.keys((await D.readDoc(E.dir, DOC.collection)).env.data.playlists).sort() };
}

test("same playlist (the engine): a duplicate another computer already took out is joined here, not deleted, though the kept one's document isn't here", async () => {
  const secret = ONE + "/s-Secret1";
  const E = await syncedTwice("taken-out", secret);
  try {
    const file = E.original();
    const prior = (await D.readDoc(E.dir, D.playlistDoc(LOW))).env;
    fs.unlinkSync(path.join(E.dir, "shared", "playlists", LOW + ".json"));
    const was = (await D.readDoc(E.dir, DOC.collection)).env;
    const { [HIGH]: out, ...playlists } = was.data.playlists;
    assert.strictEqual((await D.writeDoc(E.dir, D.makeEnvelope(DOC.collection, { ...was.data, playlists },
      { rev: was.rev + 1, writer: U.newMachineUuid(), parents: D.parentsOf(was) }))).state, "ok");
    await E.sync.now();
    const libs = () => core.STATE.libraries.map((l) => [l.uid, l.url, l.former_ids]);
    assert.deepStrictEqual(libs(), [[LOW, secret, ["lib2"]]]);
    assert.deepStrictEqual([(await core.restoreAll()).restore_report.done, fs.statSync(file).size], [1, 3000]);
    assert.strictEqual((await D.writeDoc(E.dir, prior)).state, "ok");
    await E.sync.now();
    await E.sync.now();
    assert.deepStrictEqual([libs(), await E.index()], [[[LOW, secret, ["lib2"]]], [LOW]]);
  } finally { E.restore(); }
});

test("same playlist: while a document of the group isn't here, only a uid another computer took out is joined", () => {
  const lib = (id, uid) => ownLib(id, uid, ONE, pl("one", [1]));
  const st = core.withDefaults({ libraries: [lib("lib1", LOW), lib("lib2", L1), lib("lib3", HIGH)], active: "lib1" });
  const index = (...uids) => ({ playlists: Object.fromEntries(uids.map((u, i) => [u, { pos: i }])) });
  const data = { url: ONE, snapshot: { at: 900, playlist: plDoc("one", [1]) } };
  const same = S.joinSame(st, { base: index(LOW, L1, HIGH), remote: index(LOW, L1), env: { roots: [], playlistData: (u) => u === LOW ? null : data } });
  assert.deepStrictEqual([[...same.uids], [...same.joined], st.libraries.map((l) => [l.id, l.uid])],
    [[[HIGH, LOW]], [["lib3", "lib1"]], [["lib1", LOW], ["lib2", L1]]]);
});

test("same playlist (the engine): with no other computer in the sync folder, a document this computer wrote itself doesn't keep the duplicate for ever", async () => {
  const E = await notHereYet("alone", { DJHQ_SYNC_GRACE_MS: "0" });
  try {
    await E.sync.now();
    await E.sync.now();
    assert.deepStrictEqual([await E.index(), core.STATE.libraries.map((l) => l.uid)], [[LOW], [LOW]]);
  } finally { E.restore(); }
});

test("same playlist (the engine): the document from before comes back over the one this computer wrote: joined", async () => {
  const E = await notHereYet("came-back", { DJHQ_SYNC_GRACE_MS: "0" });
  try {
    await otherMachine(E.dir, U.newMachineUuid(), {});
    await E.sync.now();
    assert.deepStrictEqual([await E.index(), core.STATE.libraries.length], [[LOW, HIGH], 2], "this computer's own: waits");
    assert.strictEqual((await D.writeDoc(E.dir, E.prior)).state, "ok");
    await E.sync.now();
    await E.sync.now();
    assert.deepStrictEqual([await E.index(), core.STATE.libraries.map((l) => l.uid)], [[LOW], [LOW]]);
  } finally { E.restore(); }
});

/** LOW and HIGH of one playlist, synced, then joined by a round; `late()` is another computer's
 *  version of LOW with another link, written from the version before the join */
async function joinedTwice(name, ids) {
  const E = await syncedTwice(name, ONE, {}, ids);
  const file = E.original();
  const before = (await D.readDoc(E.dir, D.playlistDoc(LOW))).env;
  await E.sync.now();
  assert.deepStrictEqual([await E.index(), core.STATE.libraries.map((l) => l.uid)], [[LOW], [LOW]], "joined");
  const url = "https://soundcloud.com/dj/sets/replacement";
  const late = () => D.makeEnvelope(D.playlistDoc(LOW), { ...before.data, url, snapshot: { at: 9999, playlist: plDoc("replacement", [7, 8]) } },
    { rev: before.rev + 1, writer: U.newMachineUuid(), parents: [D.versionId(before)] });
  return { ...E, file, url, late };
}

test("same playlist (the engine): another computer's link change that comes after the join brings the joined playlist back, with its originals", async () => {
  for (const how of ["the folder's version", "a conflict copy", "after a restart"]) {
    const E = await joinedTwice("late-" + how.replace(/[^a-z]+/g, "-"));
    try {
      if (how === "after a restart") restart(E);
      if (how === "a conflict copy") fs.writeFileSync(path.join(E.dir, "shared", "playlists", LOW + " (1).json"), D.envelopeText(E.late()));
      else assert.strictEqual((await D.writeDoc(E.dir, E.late())).state, "ok");
      await E.sync.now();
      await E.sync.now();
      const check = async (what) => {
        assert.deepStrictEqual(core.STATE.libraries.map((l) => [l.uid, l.url]), [[LOW, E.url], [HIGH, ONE]], what);
        assert.deepStrictEqual([await E.index(), (await E.sync.status()).conflicts], [[LOW, HIGH], 0], what);
      };
      await check(how);
      restart(E);
      await E.sync.now();
      await E.sync.now();
      await check(how + ", stable");
      core.STATE.active = core.STATE.libraries[1].id;
      assert.deepStrictEqual([(await core.restoreAll()).restore_report.done, fs.statSync(E.file).size], [1, 3000], how);
    } finally { E.restore(); }
  }
});

test("same playlist (the engine): a link change that comes while a document of the folder isn't here still brings the joined playlist back", async () => {
  for (const how of ["the playlist index isn't here", "the changed playlist's own document isn't here, a conflicted copy is"]) {
    const index = how === "the playlist index isn't here";
    const E = await joinedTwice(index ? "late-no-index" : "late-copy-only");
    try {
      const file = path.join(E.dir, "shared", ...(index ? ["collection.json"] : ["playlists", LOW + ".json"]));
      const held = fs.readFileSync(file);
      fs.unlinkSync(file);
      if (index) assert.strictEqual((await D.writeDoc(E.dir, E.late())).state, "ok");
      else fs.writeFileSync(path.join(E.dir, "shared", "playlists", LOW + " (1).json"), D.envelopeText(E.late()));
      await E.sync.now();
      await E.sync.now();
      fs.writeFileSync(file, held);
      await E.sync.now();
      await E.sync.now();
      assert.deepStrictEqual(core.STATE.libraries.map((l) => [l.uid, l.url]), [[LOW, E.url], [HIGH, ONE]], how);
      assert.deepStrictEqual([await E.index(), (await E.sync.status()).conflicts], [[LOW, HIGH], 0], how);
    } finally { E.restore(); }
  }
});

test("same playlist (the engine): the playlist that comes back gets its own originals, also when the join kept its library", async () => {
  // HIGH's library has the smaller id, so the join keeps it (under LOW's uid)
  const E = await joinedTwice("late-own-library", ["lib2", "lib1"]);
  try {
    assert.deepStrictEqual(core.STATE.libraries.map((l) => [l.id, l.uid, l.former_ids]), [["lib1", LOW, ["lib2"]]]);
    assert.strictEqual((await D.writeDoc(E.dir, E.late())).state, "ok");
    await E.sync.now();
    await E.sync.now();
    assert.deepStrictEqual(core.STATE.libraries.map((l) => [l.id, l.uid, l.former_ids]), [["lib2", LOW, undefined], ["lib1", HIGH, undefined]]);
    assert.strictEqual(core.STATE.active, "lib2", "the playlist that was open stays open");
    assert.strictEqual((await core.restoreAll()).restore_report.done, 0, "not the other one's");
    core.STATE.active = "lib1";
    assert.deepStrictEqual([(await core.restoreAll()).restore_report.done, fs.statSync(E.file).size], [1, 3000]);
  } finally { E.restore(); }
});

test("same playlist: a join that takes over a uid of the folder gives the library back to the playlist that comes back", () => {
  const st = core.withDefaults({ libraries: [ownLib("lib1", HIGH, ONE, pl("one", [1]))], active: "lib1" });
  const data = { url: ONE, snapshot: { at: 900, playlist: plDoc("one", [1]) } };
  const same = S.joinSame(st, { base: null, remote: { playlists: { [LOW]: { pos: 0 } } }, env: { roots: [], playlistData: () => data } });
  assert.deepStrictEqual(st.libraries.map((l) => [l.id, l.uid]), [["lib1", LOW]]);
  const records = [...same.took].map(([gone, t]) => ({ gone, ...t, key: core.libraryKey(st.libraries[0]), at: 0 }));
  S.unjoinLate(st, records, () => [{ url: TWO }]);
  assert.deepStrictEqual(st.libraries.map((l) => [l.id, l.uid, l.former_ids]), [["lib2", LOW, undefined], ["lib1", HIGH, undefined]]);
  assert.strictEqual(st.active, "lib2");
});

test("same playlist (the engine): while a conflict copy with another playlist's link waits for an answer, the playlists stay two in every round", async () => {
  const secret = ONE + "/s-Secret1";
  const E = await syncedTwice("late-asked", secret);
  try {
    const before = (await D.readDoc(E.dir, D.playlistDoc(LOW))).env;
    await E.sync.privateLinks({ accept: true });
    await E.sync.now();
    await E.sync.now();
    assert.deepStrictEqual([core.STATE.libraries.map((l) => [l.uid, l.url]), (await D.readDoc(E.dir, D.playlistDoc(LOW))).env.data.url], [[[LOW, secret]], secret], "joined, shared");
    const url = "https://soundcloud.com/dj/sets/replacement";
    fs.writeFileSync(path.join(E.dir, "shared", "playlists", LOW + " (1).json"), D.envelopeText(D.makeEnvelope(D.playlistDoc(LOW),
      { ...before.data, url, snapshot: { at: 9999, playlist: plDoc("replacement", [7, 8]) } }, { rev: before.rev + 1, writer: U.newMachineUuid(), parents: [D.versionId(before)] })));
    const backups = () => fs.readdirSync(path.join(E.data, "backups")).filter((f) => f.endsWith("-before-sync.djhq.db")).length;
    let first = 0;
    for (let i = 1; i <= 6; i++) {
      await E.sync.now();
      first = first || backups();
      assert.deepStrictEqual([core.STATE.libraries.map((l) => l.uid), (await E.sync.status()).conflicts > 0, backups()], [[LOW, HIGH], true, first], "round " + i);
    }
    // the user keeps this computer's link: one playlist again
    E.sync.resolve({ items: E.sync.conflicts().items.map((i) => ({ id: i.id, pick: "local" })) });
    for (let i = 0; i < 3; i++) await E.sync.now();
    assert.deepStrictEqual([core.STATE.libraries.map((l) => [l.uid, l.url]), (await E.sync.status()).conflicts], [[[LOW, secret]], 0]);
  } finally { E.restore(); }
});

test("same playlist (the engine): a link changed on this computer after the join is deliberate: nothing comes back", async () => {
  const E = await joinedTwice("late-own-change");
  try {
    Object.assign(core.STATE.libraries[0], { url: "https://soundcloud.com/dj/sets/mine", playlist: pl("mine", [5]), snap_at: 1000 });
    core.saveState();
    assert.strictEqual((await D.writeDoc(E.dir, E.late())).state, "ok");
    await E.sync.now();
    await E.sync.now();
    assert.deepStrictEqual([core.STATE.libraries.map((l) => l.uid), await E.index()], [[LOW], [LOW]]);
  } finally { E.restore(); }
});

test("private links another computer shares (the engine): a computer that joins without sharing leaves them in the folder", async () => {
  const E = await lineageEngine("join-unshared", {});
  try {
    const short = "https://on.soundcloud.com/TestShort", full = TWO + "/s-Secret1";
    const data = (url, p) => ({ url, snapshot: { at: 900, playlist: { ...p, url } } });
    const first = { [D.playlistDoc(L1)]: data(short, plDoc("one", [1, 2])), [D.playlistDoc(L2)]: data(full, plDoc("two", [3])) };
    await folderOf(E.dir, U.newMachineUuid(), { [DOC.collection]: { roots: {}, playlists: { [L1]: { pos: 0 }, [L2]: { pos: 1 } } }, ...first }, true);
    await E.sync.joinApply({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "declined", bulk: "keep_local" });
    await E.sync.now();
    for (const [doc, d] of Object.entries(first)) {
      const env = (await D.readDoc(E.dir, doc)).env;
      assert.deepStrictEqual([env.rev, env.data], [1, d], doc);
    }
    assert.deepStrictEqual([core.STATE.libraries.map((l) => l.url), (await E.sync.status()).conflicts], [[short, full], 0]);
  } finally { E.restore(); }
});

test("private links another computer shares (the engine): a computer that joins again without sharing, with the playlists it has already, leaves them in the folder", async () => {
  const E = await lineageEngine("rejoin-unshared", {});
  try {
    const short = "https://on.soundcloud.com/TestShort", full = TWO + "/s-Secret1";
    const data = (url, p) => ({ url, snapshot: { at: 900, playlist: { ...p, url } } });
    const first = { [D.playlistDoc(L1)]: data(short, plDoc("one", [1, 2])), [D.playlistDoc(L2)]: data(full, plDoc("two", [3])),
                    [DOC.tracks]: { t: { 1: { dl_dead: { urls: ["https://soundcloud.com/u/t1/s-Secret2"], at: 5 } } } } };
    await folderOf(E.dir, U.newMachineUuid(), { [DOC.collection]: { roots: {}, playlists: { [L1]: { pos: 0 }, [L2]: { pos: 1 } } }, ...first }, true);
    const join = async (bulk) => {
      await E.sync.joinApply({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "declined", bulk });
      await E.sync.now();
      await E.sync.now();
      for (const [doc, d] of Object.entries(first)) {
        const env = (await D.readDoc(E.dir, doc)).env;
        assert.deepStrictEqual([env.rev, env.data], [1, d], `${bulk}: ${doc}`);
      }
      return (await E.sync.status()).conflicts;
    };
    assert.strictEqual(await join("keep_local"), 0);
    for (const bulk of ["keep_local", "ask"]) {
      await E.sync.disable({ remove: "none" });
      assert.strictEqual(await join(bulk), 0, bulk);
      assert.deepStrictEqual(core.STATE.libraries.map((l) => l.url), [short, full]);
    }
    // another link here is a real difference: asked
    await E.sync.disable({ remove: "none" });
    core.STATE.libraries[0].url = "https://soundcloud.com/dj/sets/other";
    core.saveState();
    assert.strictEqual(await join("ask"), 1);
  } finally { E.restore(); }
});

/** every document of the sync folder as one text */
const folderText = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith(".json"))
  .map((f) => fs.readFileSync(path.join(dir, String(f)), "utf8")).join("\n");
const SHORT = "https://on.soundcloud.com/TestShort", FULL = TWO + "/s-Secret1";
const restart = (E) => E.sync.init({ dataDir: E.data, packaged: false, enqueue: (fn) => fn(), busy: () => false });
const linksJoin = (E, private_links, bulk) =>
  E.sync.joinApply({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links, bulk });
/** this computer shared its short link and its full secret link (both also as their snapshot's) */
async function sharedLinks(name) {
  const E = await lineageEngine(name, {});
  core.STATE.libraries = [ownLib("lib1", L1, SHORT, { ...pl("one", [1, 2]), url: SHORT }), ownLib("lib2", L2, FULL, { ...pl("two", [3]), url: FULL })];
  core.STATE.active = "lib1";
  core.saveState();
  await E.sync.enable({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "accepted" });
  await E.sync.now();
  assert.ok(folderText(E.dir).includes("s-Secret1") && folderText(E.dir).includes("TestShort"), "shared");
  return E;
}
/** the revisions of what a sync of the two playlists of sharedLinks writes */
const linksRevs = (E) => Promise.all([DOC.collection, DOC.tracks, D.playlistDoc(L1), D.playlistDoc(L2)]
  .map(async (d) => { const r = await D.readDoc(E.dir, d); return r.state === "ok" ? r.env.rev : r.state; }));
const linksOut = (E, what) => {
  assert.deepStrictEqual([folderText(E.dir).includes("s-Secret1"), folderText(E.dir).includes("TestShort")], [false, false], what);
  assert.deepStrictEqual(core.STATE.libraries.map((l) => l.url), [SHORT, FULL], what + ": this computer keeps its links");
};

/** a folder that can't be listed (a cloud client's error), until what this answers is called */
function listingFails(dir) {
  const real = fs.promises.readdir;
  fs.promises.readdir = async (p, ...o) => {
    if (path.relative(dir, String(p)) === "") throw Object.assign(new Error("io"), { code: "EIO" });
    return real(p, ...o);
  };
  return () => { fs.promises.readdir = real; };
}

test("private links (the engine): after sharing, sync off and joining again without sharing, this computer's links leave the folder without a question", async () => {
  for (const bulk of ["keep_local", "ask", "keep_remote"]) {
    const E = await sharedLinks("own-links-" + bulk.replace("_", "-"));
    try {
      await E.sync.disable({ remove: "none" });
      restart(E);
      assert.strictEqual((await E.sync.joinPlan({ folder: E.cloud })).conflicts_preview, 0, bulk);
      await linksJoin(E, "declined", bulk);
      linksOut(E, bulk);
      assert.strictEqual((await E.sync.status()).conflicts, 0, bulk);
      const was = await linksRevs(E);
      await E.sync.now();
      await E.sync.now();
      assert.deepStrictEqual(await linksRevs(E), was, bulk + ": nothing more to write");
    } finally { E.restore(); }
  }
});

test("private links (the engine): joined again with sharing (nothing rewritten), then sharing stopped: this computer's links leave", async () => {
  const E = await sharedLinks("own-links-again");
  try {
    const was = await linksRevs(E);
    await E.sync.disable({ remove: "none" });
    restart(E);
    await linksJoin(E, "accepted", "keep_local");
    assert.deepStrictEqual(await linksRevs(E), was, "nothing rewritten");
    await E.sync.privateLinks({ accept: false });
    await E.sync.now();
    linksOut(E, "stopped after the rejoin");
  } finally { E.restore(); }
});

test("private links (the engine): on another computer the data was copied to, the links the first one shared stay in the folder", async () => {
  const store = require("../dist/store");
  if (!store.hardwareKey()) return;   // (a system that names no hardware id)
  const copied = () => store.keepMachineId({ hostname: "Old-Mac.local", platform: process.platform, hw: "e".repeat(32) });
  for (const how of ["joins without sharing", "says it is a new one, then stops sharing", "says it is the same one, then stops sharing"]) {
    const E = await sharedLinks("own-links-" + how.replace(/[^a-z]+/g, "-"));
    try {
      if (how === "joins without sharing") await E.sync.disable({ remove: "none" });
      copied();
      restart(E);
      if (how === "joins without sharing") await linksJoin(E, "declined", "keep_local");
      else {
        await E.sync.newComputer({ is_new: how.includes("a new one") });
        await E.sync.privateLinks({ accept: false });
      }
      await E.sync.now();
      await E.sync.now();
      if (how.includes("the same one")) { linksOut(E, how); continue; }
      restart(E);
      await E.sync.now();
      assert.deepStrictEqual([folderText(E.dir).includes("s-Secret1"), folderText(E.dir).includes("TestShort")], [true, true], how);
      assert.strictEqual((await E.sync.status()).conflicts, 0, how);
    } finally { E.restore(); }
  }
});

test("private links (the engine): what an earlier build remembered as shared (in each document's memory) is carried over", async () => {
  const E = await sharedLinks("own-links-memory");
  try {
    const base = path.join(E.data, "sync-base"), own = path.join(base, "own-links.json");
    const docs = Object.values(JSON.parse(fs.readFileSync(own, "utf8")).profiles)[0];
    assert.ok(Object.keys(docs).length);
    for (const [doc, secrets] of Object.entries(docs)) {
      const f = path.join(base, "docs", doc.replace(/\//g, "~") + ".json");
      fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), secrets }));
    }
    fs.unlinkSync(own);
    restart(E);
    await E.sync.privateLinks({ accept: false });
    await E.sync.now();
    linksOut(E, "carried over");
  } finally { E.restore(); }
});

test("private links (the engine): a conflict copy of a playlist that is nowhere any more leaves the folder with this computer's link; another computer's link stays", async () => {
  const doc = D.playlistDoc(L2), other = TWO + "/s-Other1";
  for (const how of ["at once", "its document isn't in the folder", "another computer's copy, after the wait"]) {
    const E = await sharedLinks("own-links-copy-" + how.replace(/[^a-z]+/g, "-"));
    try {
      const file = (n) => path.join(E.dir, "shared", "playlists", L2 + n + ".json");
      await core.libraryOp({ op: "remove", id: "lib2" });
      await E.sync.now();
      const waits = how.includes("after the wait"), was = (await D.readDoc(E.dir, doc)).env;
      const put = (n, data, writer) => fs.writeFileSync(file(n), D.envelopeText(D.makeEnvelope(doc, data, { rev: 9, writer, parents: [D.versionId(was)] })));
      put(" (1)", was.data, waits ? U.newMachineUuid() : E.sync.machineInfo().id);
      put(" (2)", { ...was.data, url: other, snapshot: { at: 900, playlist: { ...pl("two", [3]), url: other } } }, U.newMachineUuid());
      if (how === "its document isn't in the folder") fs.unlinkSync(file(""));
      await E.sync.disable({ remove: "none" });
      process.env.DJHQ_SYNC_COPY_GRACE_MS = waits ? "3600000" : "0";
      restart(E);
      await linksJoin(E, "declined", "keep_local");
      await E.sync.now();
      // (the records still held as published: what was taken back is listed apart, under "withdrawn")
      const own = () => JSON.stringify(JSON.parse(fs.readFileSync(path.join(E.data, "sync-base", "own-links.json"), "utf8")).profiles).includes(doc);
      if (waits) {
        assert.deepStrictEqual([fs.existsSync(file(" (1)")), (await D.readDoc(E.dir, doc)).env.data.url, own()], [true, TWO, true], "the document is clean, the copy waits");
        await E.sync.now();
        assert.ok(own(), "still remembered");
        process.env.DJHQ_SYNC_COPY_GRACE_MS = "0";
        restart(E);
        await E.sync.now();
      }
      assert.deepStrictEqual([folderText(E.dir).includes("s-Secret1"), folderText(E.dir).includes("TestShort"), fs.existsSync(file(" (1)")), fs.existsSync(file(" (2)"))],
        [false, false, false, true], how);
      if (how !== "its document isn't in the folder") assert.ok(!own(), how + ": nothing more to take out");
      assert.ok(fs.readdirSync(path.join(E.data, "sync-conflicts")).some((f) => f.endsWith(L2 + " (1).json")), how + ": kept on this computer");
      const revs = await linksRevs(E);
      await E.sync.now();
      assert.deepStrictEqual(await linksRevs(E), revs, how + ": nothing more to write");
    } finally { E.restore(); }
  }
});

test("private links (the engine): a conflict copy of a playlist that is nowhere any more waits for a round that reads the folder's index", async () => {
  const E = await sharedLinks("own-links-copy-named");
  try {
    await E.sync.privateLinks({ accept: false });
    const put = (uid) => fs.writeFileSync(path.join(E.dir, "shared", "playlists", uid + " (1).json"), fs.readFileSync(path.join(E.dir, "shared", "playlists", uid + ".json")));
    put(L2);
    // the index can't be read in this round: not known whether another computer has the playlist
    const index = path.join(E.dir, "shared", "collection.json"), held = fs.readFileSync(index);
    core.STATE.libraries = core.STATE.libraries.filter((l) => l.uid !== L2);
    core.saveState();
    fs.writeFileSync(index, held.subarray(0, 20));
    await E.sync.now();
    assert.ok(fs.existsSync(path.join(E.dir, "shared", "playlists", L2 + " (1).json")));
    fs.writeFileSync(index, held);
    await E.sync.now();
    await E.sync.now();
    assert.ok(!folderText(E.dir).includes("s-Secret1"), "gone once it can");
  } finally { E.restore(); }
});

test("private links (the engine): own-links.json can't be written at the start: DJ HQ starts, forgets nothing, and writes it once it can", async () => {
  for (const how of ["the file", "the folder"]) {
    if (how === "the folder" && (process.platform === "win32" || process.getuid() === 0)) continue;   // (no read-only folders there)
    const E = await sharedLinks("own-links-unwritable-" + how.slice(4));
    const base = path.join(E.data, "sync-base"), own = path.join(base, "own-links.json");
    const block = () => how === "the file" ? fs.mkdirSync(own + ".tmp") : fs.chmodSync(base, 0o555);
    const free = () => how === "the file" ? fs.rmdirSync(own + ".tmp") : fs.chmodSync(base, 0o755);
    let blocked = false;
    try {
      const docs = Object.values(JSON.parse(fs.readFileSync(own, "utf8")).profiles)[0], mem = {};
      for (const [doc, secrets] of Object.entries(docs)) {
        const f = path.join(base, "docs", doc.replace(/\//g, "~") + ".json");
        fs.writeFileSync(f, mem[f] = JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), secrets }));
      }
      const kept = () => { for (const [f, t] of Object.entries(mem)) assert.strictEqual(fs.readFileSync(f, "utf8"), t, how + ": the earlier build's memory is as it was"); };
      fs.unlinkSync(own);
      block(); blocked = true;
      restart(E);
      core.STATE.libraries[0].seen_mark = 5;
      core.saveState();
      await E.sync.now();
      kept();
      free(); blocked = false;
      await E.sync.now();
      assert.deepStrictEqual(Object.values(JSON.parse(fs.readFileSync(own, "utf8")).profiles)[0], docs, how);
      await E.sync.privateLinks({ accept: false });
      await E.sync.now();
      linksOut(E, how);

      // switched off meanwhile: not forgotten either, also over the next join
      for (const [f, t] of Object.entries(mem)) fs.writeFileSync(f, t);
      fs.unlinkSync(own);
      block(); blocked = true;
      restart(E);
      await assert.rejects(E.sync.disable({ remove: "none" }), { code: "sync_failed" });
      kept();
      free(); blocked = false;
      await E.sync.disable({ remove: "none" });
      await linksJoin(E, "accepted", "keep_local");
      assert.ok(fs.existsSync(own));
      if (how === "the folder") continue;   // (nothing at all can be saved there: the answer below is refused)
      // and a new machine id
      fs.unlinkSync(own);
      block(); blocked = true;
      await E.sync.newComputer({ is_new: true });
    } finally { if (blocked) free(); E.restore(); }
  }
});

test("private links (the engine): sync isn't switched off while what an earlier build remembered as shared can't be saved; once it can, the links leave after a rejoin without sharing", async () => {
  const E = await sharedLinks("own-links-off-unsaved");
  const base = path.join(E.data, "sync-base"), own = path.join(base, "own-links.json");
  let blocked = false;
  try {
    for (const [doc, secrets] of Object.entries(Object.values(JSON.parse(fs.readFileSync(own, "utf8")).profiles)[0])) {
      const f = path.join(base, "docs", doc.replace(/\//g, "~") + ".json");
      fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), secrets }));
    }
    fs.unlinkSync(own);
    fs.mkdirSync(own + ".tmp"); blocked = true;
    restart(E);
    const files = () => [folderText(E.dir), fs.readFileSync(path.join(base, "config.json"), "utf8")];
    const was = files();
    for (const remove of ["none", "machine"]) await assert.rejects(E.sync.disable({ remove }), { code: "sync_failed" }, remove);
    assert.deepStrictEqual([(await E.sync.status()).enabled, files()], [true, was], "sync stays on, nothing removed");
    fs.rmdirSync(own + ".tmp"); blocked = false;
    await E.sync.disable({ remove: "none" });
    restart(E);
    await linksJoin(E, "declined", "keep_local");
    linksOut(E, "rejoined without sharing");
  } finally { if (blocked) fs.rmdirSync(own + ".tmp"); E.restore(); }
});

test("private links (the engine): deleting the sync folder is refused, with nothing deleted, while what an earlier build remembered as shared can't be saved, whatever the folder holds; once it can, it goes", async () => {
  const E = await sharedLinks("own-links-remove-unsaved");
  const base = path.join(E.data, "sync-base"), own = path.join(base, "own-links.json"), away = E.dir + ".away";
  let blocked = false;
  try {
    for (const [doc, secrets] of Object.entries(Object.values(JSON.parse(fs.readFileSync(own, "utf8")).profiles)[0])) {
      const f = path.join(base, "docs", doc.replace(/\//g, "~") + ".json");
      fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), secrets }));
    }
    fs.unlinkSync(own);
    fs.mkdirSync(own + ".tmp"); blocked = true;
    restart(E);
    const config = () => fs.readFileSync(path.join(base, "config.json"), "utf8"), was = config();
    const files = () => fs.readdirSync(E.dir, { recursive: true }).map(String).sort(), had = files();
    const refused = async (how) => {
      await assert.rejects(E.sync.disable({ remove: "all" }), { code: "sync_failed" }, how);
      assert.deepStrictEqual([(await E.sync.status()).enabled, config()], [true, was], how + ": sync stays on");
    };
    const kept = (how) => assert.deepStrictEqual(files(), had, how + ": nothing deleted");
    await refused("as it is");
    kept("as it is");
    fs.renameSync(E.dir, away);
    try { await refused("the folder is not there"); } finally { fs.renameSync(away, E.dir); }
    const unlisted = listingFails(path.join(E.dir, "shared", "playlists"));
    try { await refused("the playlists can't be listed"); } finally { unlisted(); }
    kept("the playlists can't be listed");
    const real = fs.promises.unlink;
    fs.promises.unlink = async (p) => {
      if (String(p).endsWith(L2 + ".json")) throw Object.assign(new Error("io"), { code: "EIO" });
      return real(p);
    };
    try { await refused("a document can't be removed"); } finally { fs.promises.unlink = real; }
    kept("a document can't be removed");
    fs.rmdirSync(own + ".tmp"); blocked = false;
    const r = await E.sync.disable({ remove: "all" });
    assert.deepStrictEqual([r.enabled, r.removed, fs.existsSync(E.dir)], [false, { folder: E.dir, gone: true }, false]);
  } finally { if (blocked) fs.rmdirSync(own + ".tmp"); E.restore(); }
});

test("private links (the engine): deleting the sync folder forgets the links this computer shared only when the folder is surely gone", async () => {
  for (const how of ["it stops answering", "its drive goes away", "the playlists can't be listed", "it goes"]) {
    const E = await sharedLinks("own-links-gone-" + how.replace(/[^a-z]+/g, "-"));
    const own = path.join(E.data, "sync-base", "own-links.json"), away = E.cloud + ".away";
    const shared = () => Object.values(JSON.parse(fs.readFileSync(own, "utf8")).profiles).flatMap((docs) => Object.keys(docs));
    const real = { stat: fs.promises.stat, unlink: fs.promises.unlink };
    let off = false, undo = () => {};
    const inside = (p) => String(p) === E.dir || String(p).startsWith(E.dir + path.sep);
    if (how === "it stops answering") fs.promises.stat = async (p) => { if (off && inside(p)) throw Object.assign(new Error("io"), { code: "EIO" }); return real.stat(p); };
    if (how.startsWith("it stops") || how.startsWith("its drive")) fs.promises.unlink = async (p) => {
      if (inside(p) && !off) { off = true; if (how.startsWith("its drive")) fs.renameSync(E.cloud, away); }
      if (off && inside(p)) throw Object.assign(new Error("io"), { code: "EIO" });
      return real.unlink(p);
    };
    if (how.startsWith("the playlists")) undo = listingFails(path.join(E.dir, "shared", "playlists"));
    try {
      const had = shared();
      assert.ok(had.length, how);
      const r = await E.sync.disable({ remove: "all" });
      assert.deepStrictEqual([r.enabled, r.removed.gone, shared()], how === "it goes" ? [false, true, []] : [false, false, had], how);
    } finally {
      Object.assign(fs.promises, real);
      undo();
      if (fs.existsSync(away)) fs.renameSync(away, E.cloud);
      E.restore();
    }
  }
});

test("private links (the engine): a copy or an old version of a removed playlist's document that arrives after the folder was cleaned loses this computer's link too; another computer's link stays", async () => {
  const doc = D.playlistDoc(L2), other = TWO + "/s-Other1";
  const E = await sharedLinks("own-links-late");
  try {
    const file = (n) => path.join(E.dir, "shared", "playlists", L2 + n + ".json");
    const old = (await D.readDoc(E.dir, doc)).env, oldText = fs.readFileSync(file(""), "utf8");
    const put = (n, data, writer) => fs.writeFileSync(file(n), D.envelopeText(D.makeEnvelope(doc, data, { rev: 9, writer, parents: [D.versionId(old)] })));
    const clean = (what) => assert.ok(!folderText(E.dir).includes("s-Secret1"), what);
    const kept = (n) => fs.readdirSync(path.join(E.data, "sync-conflicts")).some((f) => f.endsWith(L2 + n + ".json"));
    const quiet = async (what) => {
      const was = [await linksRevs(E), fs.readFileSync(path.join(E.data, "sync-base", "own-links.json"), "utf8")];
      await E.sync.now();
      await E.sync.now();
      assert.deepStrictEqual([await linksRevs(E), fs.readFileSync(path.join(E.data, "sync-base", "own-links.json"), "utf8")], was, what + ": two more rounds change nothing");
    };
    await core.libraryOp({ op: "remove", id: "lib2" });
    await E.sync.now();
    await E.sync.privateLinks({ accept: false });
    await E.sync.now();
    clean("the folder is clean first");

    // copies that arrive only now: this computer's own, one another computer wrote, one with only that one's link
    process.env.DJHQ_SYNC_COPY_GRACE_MS = "3600000";
    restart(E);
    put(" (1)", old.data, E.sync.machineInfo().id);
    put(" (2)", old.data, U.newMachineUuid());
    put(" (3)", { ...old.data, url: other, snapshot: { at: 900, playlist: { ...pl("two", [3]), url: other } } }, U.newMachineUuid());
    await E.sync.now();
    assert.deepStrictEqual([" (1)", " (2)", " (3)"].map((n) => fs.existsSync(file(n))), [false, true, true], "another computer's waits");
    process.env.DJHQ_SYNC_COPY_GRACE_MS = "0";
    restart(E);
    await E.sync.now();
    assert.deepStrictEqual([" (1)", " (2)", " (3)"].map((n) => fs.existsSync(file(n))), [false, false, true]);
    assert.deepStrictEqual([kept(" (1)"), kept(" (2)")], [true, true], "kept on this computer");
    clean("the copies");
    await quiet("the copies");

    // and the document's old version, over a restart and sync switched off and joined again
    await E.sync.disable({ remove: "none" });
    restart(E);
    fs.writeFileSync(file(""), oldText);
    await linksJoin(E, "declined", "keep_local");
    await E.sync.now();
    clean("the document");
    assert.strictEqual((await D.readDoc(E.dir, doc)).env.data.url, TWO);
    await quiet("the document");

    await E.sync.disable({ remove: "all" });
    assert.ok(!fs.readFileSync(path.join(E.data, "sync-base", "own-links.json"), "utf8").includes(doc), "they went with the folder");
  } finally { E.restore(); }
});

test("private links (the engine): while own-links.json can't be written, no link of this computer goes into the folder; once it can they do, and are known as its own after a restart", async () => {
  const E = await lineageEngine("own-links-ahead", {});
  const own = path.join(E.data, "sync-base", "own-links.json");
  let blocked = false;
  try {
    core.STATE.libraries = [ownLib("lib1", L1, SHORT, { ...pl("one", [1, 2]), url: SHORT })];
    core.STATE.active = "lib1";
    core.saveState();
    await E.sync.enable({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "declined" });
    await E.sync.now();
    const holds = () => [folderText(E.dir).includes("TestShort"), folderText(E.dir).includes("s-Secret1")];
    assert.deepStrictEqual(holds(), [false, false]);
    fs.mkdirSync(own + ".tmp"); blocked = true;
    await E.sync.privateLinks({ accept: true });
    // a playlist with a secret and one without, both new
    core.STATE.libraries = [...core.STATE.libraries, ownLib("lib2", L2, FULL, { ...pl("two", [3]), url: FULL }), ownLib("lib3", HIGH, ONE, pl("one", [1]))];
    core.saveState();
    for (let i = 0; i < 2; i++) {
      await E.sync.now();
      assert.deepStrictEqual(holds(), [false, false], "nothing goes out before it is on record");
      assert.strictEqual((await E.sync.status()).error, "sync_write_failed");
      assert.strictEqual((await D.readDoc(E.dir, D.playlistDoc(HIGH))).state, "ok", "the others go out");
    }
    fs.rmdirSync(own + ".tmp"); blocked = false;
    await E.sync.now();
    assert.deepStrictEqual(holds(), [true, true], "shared");
    restart(E);
    await E.sync.privateLinks({ accept: false });
    await E.sync.now();
    assert.deepStrictEqual(holds(), [false, false], "and taken back");
  } finally { if (blocked) fs.rmdirSync(own + ".tmp"); E.restore(); }
});

test("private links: taking back a tracks record keeps the document valid (a short link there stays, a secret is cut)", () => {
  const data = { t: { 1: { dl_dead: { urls: [SHORT, "https://soundcloud.com/u/t1/s-Secret2"], at: 5 } } } };
  const out = S.withoutOwnSecrets(DOC.tracks, data, () => true);
  S.validateDoc(DOC.tracks, out);
  assert.ok(!JSON.stringify(out).includes("s-Secret2"), JSON.stringify(out));
});

test("lineage (a): five offline rounds, then the other computer's version on the common one: a clean three-way merge; an earlier build's memory (whole bases) reads too", async () => {
  const E = await lineageEngine("offline5", { 1001: "have" });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    await E.sync.now();
    const v0 = await tracksOf(E.dir);
    const O = U.newMachineUuid();
    const vO = D.makeEnvelope(DOC.tracks, { t: { ...clone(v0.data.t), 3001: { override: "have" } } }, { rev: v0.rev + 1, writer: O, parents: D.parentsOf(v0) });
    for (let i = 1; i <= 5; i++) { setOverride(String(1100 + i), "missing"); await E.sync.now(); }
    // the memory as an earlier build kept it: every base whole (the engine reads it, then keeps patches)
    const memFile = path.join(E.data, "sync-base", "docs", "shared~tracks.json");
    const mem = JSON.parse(fs.readFileSync(memFile, "utf8"));
    assert.ok(mem.hist.length >= 6 && mem.hist[0].base && mem.hist.slice(1).every((h) => h.patch && !h.base), "the newest whole, the older ones as patches");
    let flat = S.flatDoc(DOC.tracks, mem.hist[0].base);
    const whole = mem.hist.map((h, i) => {
      if (i) { for (const [k, v] of Object.entries(h.patch.s)) flat.set(k, v); for (const k of h.patch.d) flat.delete(k); }
      return { vid: h.vid, base: S.unflatten(new Map(flat)) };
    });
    assert.deepStrictEqual(whole[whole.length - 1].base.t, v0.data.t, "the oldest kept is the common version");
    fs.writeFileSync(memFile, JSON.stringify({ ...mem, hist: whole }));
    E.sync.init({ dataDir: E.data, packaged: false, enqueue: (fn) => fn() });
    await loseTo(E.dir, vO, "tracks (Laptop's conflicted copy 2026-12-05).json");
    await E.sync.now();
    assert.deepStrictEqual(core.STATE.overrides, { 1001: "have", 1101: "missing", 1102: "missing", 1103: "missing", 1104: "missing", 1105: "missing", 3001: "have" });
    const after = await tracksOf(E.dir);
    assert.deepStrictEqual(after.data.t, { 1001: { override: "have" }, ...Object.fromEntries([1, 2, 3, 4, 5].map((i) => [String(1100 + i), { override: "missing" }])), 3001: { override: "have" } });
    assert.deepStrictEqual([(await E.sync.status()).conflicts, copiesIn(E.dir)], [0, []], "no conflict; the copy went out once a version named it");
    assert.strictEqual(after.parents[0], D.versionId(vO));
  } finally { E.restore(); }
});

test("lineage (a): forty offline rounds (past the bases kept): the version the other computer says it synced is kept, named in every write, and is the base", async () => {
  const E = await lineageEngine("offline40", { 1001: "have", 1002: "have" });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "declined" });
    await E.sync.now();
    const v0 = await tracksOf(E.dir);
    const O = U.newMachineUuid();
    await otherMachine(E.dir, O, { [DOC.tracks]: D.versionId(v0) });
    for (let i = 1; i <= 40; i++) { setOverride(String(1100 + i), "missing"); await E.sync.now(); }
    const mine = await tracksOf(E.dir);
    assert.ok(mine.parents.includes(D.versionId(v0)), "the other computer's version named after 40 writes");
    assert.strictEqual(mine.parents.length, D.MAX_PARENTS);
    const mem = JSON.parse(fs.readFileSync(path.join(E.data, "sync-base", "docs", "shared~tracks.json"), "utf8"));
    assert.ok(mem.hist.some((h) => h.vid === D.versionId(v0)), "its base kept past the newest " + mem.hist.length);
    // the other computer changed one record meanwhile and deleted another; its version lands, ours is the copy
    const t = clone(v0.data.t); t[1001] = { override: "missing" }; delete t[1002]; t[3001] = { override: "have" };
    const vO = D.makeEnvelope(DOC.tracks, { t }, { rev: v0.rev + 1, writer: O, parents: D.parentsOf(v0) });
    await loseTo(E.dir, vO, "tracks (Laptop's conflicted copy 2026-12-05).json");
    await E.sync.now();
    const want = { 1001: "missing", 3001: "have" };
    for (let i = 1; i <= 40; i++) want[1100 + i] = "missing";
    assert.deepStrictEqual(core.STATE.overrides, want, "both sides' changes, the other's deletion too");
    assert.deepStrictEqual([(await E.sync.status()).conflicts, copiesIn(E.dir)], [0, []]);
  } finally { E.restore(); }
});

test("lineage (b): more than MAX_PARENTS versions on the other computer, none naming a version this computer knows: two-way, nothing lost, the differences asked", async () => {
  const E = await lineageEngine("parents20", { 1001: "have" });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    await E.sync.now();
    const v0 = await tracksOf(E.dir);
    const O = U.newMachineUuid();
    let prev = v0; const d = clone(v0.data);
    for (let i = 1; i <= 20; i++) {
      d.t[String(3000 + i)] = { override: "have" };
      prev = D.makeEnvelope(DOC.tracks, clone(d), { rev: prev.rev + 1, writer: O, parents: D.parentsOf(prev) });
    }
    assert.ok(!prev.parents.includes(D.versionId(v0)), "the common version fell off the list");
    setOverride("1005", "missing"); setOverride("1001", "missing");
    await E.sync.now();
    await loseTo(E.dir, prev, "tracks (Studio's conflicted copy 2026-12-05).json");
    await E.sync.now();
    const o = core.STATE.overrides;
    assert.deepStrictEqual([o[1001], o[1005], Object.keys(o).filter((k) => k >= "3001" && k <= "3020").length], ["missing", "missing", 20], "this computer's changes stay");
    const st = await E.sync.status();
    assert.deepStrictEqual([st.state, st.conflicts], ["conflicts", 1], "1001: the two values asked");
    const t = (await tracksOf(E.dir)).data.t;
    assert.deepStrictEqual([t[1005]?.override, Object.keys(t).length], ["missing", 22], "the folder has everything");
  } finally { E.restore(); }
});

test("lineage (b): more than MAX_PARENTS versions that name this computer's last synced version (its machine document): a clean three-way merge", async () => {
  const E = await lineageEngine("anchor", { 1001: "have", 1002: "have" });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    await E.sync.now();
    const v0 = await tracksOf(E.dir);
    const me = E.sync.machineInfo().id;
    const myMachine = (await D.readDoc(E.dir, D.machineDoc(me))).env.data;
    assert.strictEqual(myMachine.synced[DOC.tracks], D.versionId(v0), "this computer says which version it has");
    // the other computer's writes keep naming it (what its engine does: lineageOf's anchors)
    const O = U.newMachineUuid();
    let prev = v0; const d = clone(v0.data);
    delete d.t[1002];
    for (let i = 1; i <= 20; i++) {
      d.t[String(3000 + i)] = { override: "have" };
      const parents = [...new Set([...D.parentsOf(prev).slice(0, D.MAX_PARENTS - 1), D.versionId(v0)])];
      prev = D.makeEnvelope(DOC.tracks, clone(d), { rev: prev.rev + 1, writer: O, parents });
    }
    setOverride("1005", "missing"); setOverride("1001", "missing");
    await E.sync.now();
    await loseTo(E.dir, prev, "tracks (Studio's conflicted copy 2026-12-05).json");
    await E.sync.now();
    const o = core.STATE.overrides;
    assert.deepStrictEqual([o[1001], o[1005], o[1002], Object.keys(o).length], ["missing", "missing", undefined, 22], "both sides' changes; the other's deletion applied");
    assert.strictEqual((await E.sync.status()).conflicts, 0);
  } finally { E.restore(); }
});

test("lineage: a clean conflicted copy of this computer's leaves the folder only once a written version names it", async () => {
  const E = await lineageEngine("copyout", { 1001: "have" });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    await E.sync.now();
    const v0 = await tracksOf(E.dir);
    setOverride("1002", "have");
    await E.sync.now();
    const a1 = await tracksOf(E.dir);
    // the other computer's version has the same records (it made the same change) but doesn't name ours
    const O = U.newMachineUuid();
    const vO = D.makeEnvelope(DOC.tracks, clone(a1.data), { rev: v0.rev + 1, writer: O, parents: D.parentsOf(v0) });
    await loseTo(E.dir, vO, "tracks (1).json");
    await E.sync.now();
    const now = await tracksOf(E.dir);
    assert.strictEqual(now.writer, E.sync.machineInfo().id, "written again (nothing new in it but the lineage)");
    assert.ok(now.parents.includes(D.versionId(a1)) && now.parents.includes(D.versionId(vO)));
    assert.deepStrictEqual(copiesIn(E.dir), [], "then the copy goes");
    assert.ok(fs.readdirSync(path.join(E.data, "sync-conflicts")).some((f) => f.endsWith("shared_tracks (1).json")), "kept on this computer");
  } finally { E.restore(); }
});

test("lineage (d): a document gone from the folder for GRACE_MS is written again from its base, naming that base's version", async () => {
  const E = await lineageEngine("standin", { 1001: "have" }, { DJHQ_SYNC_GRACE_MS: "150" });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    await E.sync.now();
    const v0 = await tracksOf(E.dir);
    fs.rmSync(path.join(E.dir, "shared", "tracks.json"));
    await E.sync.now();
    assert.ok(!fs.existsSync(path.join(E.dir, "shared", "tracks.json")), "not within the grace time");
    await new Promise((r) => setTimeout(r, 200));
    setOverride("1002", "have");
    await E.sync.now();
    const back = await tracksOf(E.dir);
    assert.deepStrictEqual(Object.keys(back.data.t).sort(), ["1001", "1002"]);
    assert.strictEqual(back.parents?.[0], D.versionId(v0), "its parents name the version whose base stood in");
  } finally { E.restore(); }
});

/** a folder another computer ("A") set up: manifest, its documents, its machine document */
async function folderOf(dir, A, docs, synced) {
  await D.createFolder(dir, D.newManifest({ machine: A }));
  const envs = {};
  for (const [doc, data] of Object.entries(docs)) {
    envs[doc] = D.makeEnvelope(doc, data, { rev: 1, writer: A });
    assert.strictEqual((await D.writeDoc(dir, envs[doc])).state, "ok");
  }
  if (synced) await otherMachine(dir, A, Object.fromEntries(Object.entries(envs).map(([d, e]) => [d, D.versionId(e)])), "Studio");
  return envs;
}
test("lineage (c): joining while tracks.json isn't downloaded yet: the document waits (never written as new), then merges when it arrives; nothing lost", async () => {
  const E = await lineageEngine("join-wait", { 2001: "have" });
  try {
    const A = U.newMachineUuid();
    fs.mkdirSync(E.dir, { recursive: true }); fs.rmdirSync(E.dir);
    const envs = await folderOf(E.dir, A, { [DOC.collection]: { roots: {}, playlists: {} }, [DOC.tracks]: { t: { 1001: { override: "have" }, 1002: { override: "missing" } } } }, true);
    const aside = path.join(E.cloud, "tracks.aside");
    fs.renameSync(path.join(E.dir, "shared", "tracks.json"), aside);   // the cloud client hasn't brought it yet
    await E.sync.joinApply({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "declined", bulk: "keep_local" });
    assert.ok(!fs.existsSync(path.join(E.dir, "shared", "tracks.json")), "not written as a new document");
    const st = await E.sync.status();
    assert.deepStrictEqual([st.state, st.waiting], ["not_downloaded", [DOC.tracks + ":not_downloaded"]]);
    fs.renameSync(aside, path.join(E.dir, "shared", "tracks.json"));
    await E.sync.now();
    assert.deepStrictEqual(core.STATE.overrides, { 1001: "have", 1002: "missing", 2001: "have" });
    const t = await tracksOf(E.dir);
    assert.deepStrictEqual(Object.keys(t.data.t).sort(), ["1001", "1002", "2001"]);
    assert.strictEqual(t.parents[0], D.versionId(envs[DOC.tracks]));
    assert.strictEqual((await E.sync.status()).state, "synced");
  } finally { E.restore(); }
});
test("lineage (c): documents that arrive after the manifest (no machine document yet either): wait GRACE_MS, merged when they come; a document nobody has is new at once", async () => {
  const E = await lineageEngine("join-late", { 2001: "have" }, { DJHQ_SYNC_GRACE_MS: "60000" });
  try {
    const A = U.newMachineUuid();
    const envs = await folderOf(E.dir, A, { [DOC.collection]: { roots: {}, playlists: {} }, [DOC.tracks]: { t: { 1001: { override: "have" } } } }, true);
    const shared = path.join(E.dir, "shared"), machines = path.join(E.dir, "machines");
    const aside = tmpDir("aside");
    for (const f of ["tracks.json"]) fs.renameSync(path.join(shared, f), path.join(aside, f));
    fs.renameSync(path.join(machines, `${A}.json`), path.join(aside, "machine.json"));
    await E.sync.joinApply({ folder: E.cloud, scope: { settings: true, playlists: true, files: false }, private_links: "declined", bulk: "keep_local" });
    assert.ok(!fs.existsSync(path.join(shared, "tracks.json")) && !fs.existsSync(path.join(shared, "settings.json")), "nothing written as new while nobody says");
    assert.strictEqual((await E.sync.status()).state, "not_downloaded");
    // the machine document comes: it names tracks (wait on) and not settings (new: written now)
    fs.renameSync(path.join(aside, "machine.json"), path.join(machines, `${A}.json`));
    await E.sync.now();
    assert.ok(fs.existsSync(path.join(shared, "settings.json")), "settings: nobody has it, written as new");
    assert.ok(!fs.existsSync(path.join(shared, "tracks.json")), "tracks: still waiting");
    fs.renameSync(path.join(aside, "tracks.json"), path.join(shared, "tracks.json"));
    await E.sync.now();
    assert.deepStrictEqual(core.STATE.overrides, { 1001: "have", 2001: "have" });
    assert.strictEqual((await tracksOf(E.dir)).parents[0], D.versionId(envs[DOC.tracks]));
    assert.strictEqual((await E.sync.status()).state, "synced");
  } finally { E.restore(); }
});
test("lineage (c): an earlier build's folder (machine documents without `synced`): a missing document is written as new after GRACE_MS", async () => {
  const E = await lineageEngine("join-old", { 2001: "have" }, { DJHQ_SYNC_GRACE_MS: "150" });
  try {
    const A = U.newMachineUuid();
    await folderOf(E.dir, A, { [DOC.collection]: { roots: {}, playlists: {} } }, false);
    await E.sync.joinApply({ folder: E.cloud, scope: { settings: false, playlists: true, files: false }, private_links: "declined", bulk: "keep_local" });
    assert.ok(!fs.existsSync(path.join(E.dir, "shared", "tracks.json")));
    await new Promise((r) => setTimeout(r, 200));
    await E.sync.now();
    assert.deepStrictEqual((await tracksOf(E.dir)).data.t, { 2001: { override: "have" } });
  } finally { E.restore(); }
});

test("switching off with \"everything\": only DJ HQ's files leave the sync folder; a music folder or the user's files in it stay, and the folder with them", async () => {
  const E = await lineageEngine("off-all", { 1001: "have" });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    await E.sync.now();
    const sh = path.join(E.dir, "shared");
    // what DJ HQ puts there besides the documents: a conflicted copy, a manifest copy, a lease, a temp file
    fs.copyFileSync(path.join(sh, "tracks.json"), path.join(sh, "tracks (1).json"));
    fs.copyFileSync(path.join(E.dir, D.MANIFEST_FILE), path.join(E.dir, "djhq-sync (1).json"));
    fs.mkdirSync(path.join(E.dir, "locks"), { recursive: true });
    const R = U.newUid ? U.newUid() : "0123456789abcdef";
    fs.writeFileSync(path.join(E.dir, "locks", `${R}.${E.sync.machineInfo().id}.json`), JSON.stringify({ kind: "djhq-lease", v: 1, root_uid: R, machine: E.sync.machineInfo().id, name: "Here", op: "tags", since: 1, expires: 2 }));
    fs.writeFileSync(path.join(sh, ".~tracks.json.1a2b.tmp"), "half");
    fs.writeFileSync(path.join(sh, ".DS_Store"), "x");
    // and what isn't DJ HQ's: the user's note, a music folder (synthetic bytes), a JSON file of theirs
    fs.writeFileSync(path.join(E.dir, "notes.txt"), "mine");
    fs.mkdirSync(path.join(E.dir, "Music"));
    fs.writeFileSync(path.join(E.dir, "Music", "Synthetic - Track.mp3"), Buffer.alloc(2048, 7));
    fs.writeFileSync(path.join(sh, "my-list.json"), JSON.stringify({ mine: true }));
    // a round asked for while it switches off doesn't start (the folder is going away)
    const off = E.sync.disable({ remove: "all" });
    E.sync.pull("focus"); E.sync.markDirty();
    const r = await off;
    await new Promise((res) => setTimeout(res, 400));
    assert.deepStrictEqual([r.enabled, r.removed], [false, { folder: E.dir, gone: false }]);
    const left = [];
    const walk = (d, rel = "") => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const x = rel ? rel + "/" + e.name : e.name; if (e.isDirectory()) walk(path.join(d, e.name), x); else left.push(x); } };
    walk(E.dir);
    assert.deepStrictEqual(left.sort(), ["Music/Synthetic - Track.mp3", "notes.txt", "shared/.DS_Store", "shared/my-list.json"], "(a folder that stays keeps its desktop file)");
    // a folder of DJ HQ's files only goes entirely
    const E2 = await lineageEngine("off-all-clean", { 1001: "have" });
    try {
      await E2.sync.enable({ folder: E2.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
      fs.writeFileSync(path.join(E2.dir, "shared", "Thumbs.db"), "x");
      // (Windows: the cloud client holds a document a moment, EBUSY twice: tried again, it goes too)
      const unlink = fs.promises.unlink;
      let held = 0, r2;
      fs.promises.unlink = async (p) => { if (/tracks\.json$/.test(String(p)) && held++ < 2) throw Object.assign(new Error("busy"), { code: "EBUSY" }); return unlink(p); };
      try { r2 = await E2.sync.disable({ remove: "all" }); } finally { fs.promises.unlink = unlink; }
      assert.strictEqual(held, 3, "two refusals, then removed");
      assert.deepStrictEqual([r2.removed, fs.existsSync(E2.dir), fs.existsSync(E2.cloud)], [{ folder: E2.dir, gone: true }, false, true]);
    } finally { E2.restore(); }
  } finally { E.restore(); }
});

test("a music folder is never added in or around the sync folder while sync is on (nor mapped there by a join)", async () => {
  const E = await lineageEngine("root-guard", {});
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    const inside = path.join(E.dir, "Music"), apart = tmpDir("music-apart");
    fs.mkdirSync(inside);
    await assert.rejects(core.collectionOp({ op: "add_root", dir: inside }), (e) => e.code === "root_in_sync_folder" && e.vars.folder === E.dir);
    await assert.rejects(core.collectionOp({ op: "add_root", dir: E.cloud }), (e) => e.code === "root_in_sync_folder", "around it");
    await core.collectionOp({ op: "add_root", dir: apart });
    assert.deepStrictEqual(core.collection().roots.map((r) => r.path), [apart]);
    await E.sync.disable({ remove: "none" });
    await core.collectionOp({ op: "add_root", dir: inside });
    assert.strictEqual(core.collection().roots.length, 2, "sync off: the folder is just a folder");
  } finally { E.restore(); }
  const J = await lineageEngine("root-guard-join", {});
  try {
    const A = U.newMachineUuid(), uid = core.STATE.collection?.roots?.[0]?.uid || "00112233445566aa";
    await folderOf(J.dir, A, { [DOC.collection]: { roots: { [uid]: { label: "Music" } }, playlists: {} } }, true);
    fs.mkdirSync(path.join(J.dir, "Music"));
    await assert.rejects(J.sync.joinApply({ folder: J.cloud, roots: { [uid]: path.join(J.dir, "Music") }, scope: { settings: true, playlists: true, files: true }, private_links: "declined", bulk: "keep_local" }),
      (e) => e.code === "root_in_sync_folder");
    assert.deepStrictEqual([core.collection().roots, (await J.sync.status()).enabled], [[], false]);
  } finally { J.restore(); }
});

test("private links: stop sharing after sharing them: the ones this computer shared leave the folder (later writes too); another computer's stay; this computer keeps its own", async () => {
  const E = await lineageEngine("priv-stop", {});
  try {
    const secret = "https://soundcloud.com/dj-x/sets/promo/s-AbCdEf123", track = "https://soundcloud.com/dj-x/t/s-Zz9";
    const short = "https://on.soundcloud.com/AbCd123";
    core.STATE.libraries = [
      { id: "lib1", dir: "", url: secret, playlist: { title: "Promo", url: secret, tracks: [{ id: 42, title: "T", user: "u", pub_artist: null, dur: 100, url: track, art: "" }] } },
      { id: "lib2", dir: "", url: "https://soundcloud.com/dj-y/sets/b", playlist: null },
      { id: "lib3", dir: "", url: short, playlist: null },
    ];
    core.STATE.active = "lib1";
    core.ensureUids(core.STATE);
    core.saveState();
    const [u1, u2, u3] = core.STATE.libraries.map((l) => l.uid);
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "accepted" });
    const pl = async (u) => (await D.readDoc(E.dir, D.playlistDoc(u))).env;
    assert.deepStrictEqual([(await pl(u1)).data.url, (await pl(u1)).data.snapshot.playlist.tracks[0].url, (await pl(u3)).data.url], [secret, track, short]);
    // another computer shares its own private link of playlist 2 (this one takes it)
    const B = U.newMachineUuid(), bSecret = "https://soundcloud.com/dj-y/sets/b/s-BbBb1234";
    const was = await pl(u2);
    await D.writeDoc(E.dir, D.makeEnvelope(was.doc, { ...was.data, url: bSecret }, { rev: was.rev + 1, writer: B, parents: D.parentsOf(was) }));
    await E.sync.now();
    assert.strictEqual(core.STATE.libraries[1].url, bSecret);
    // stop sharing: this computer's own go at the next sync
    await E.sync.privateLinks({ accept: false });
    await E.sync.now();
    assert.deepStrictEqual([(await pl(u1)).data.url, (await pl(u1)).data.snapshot.playlist.tracks[0].url], ["https://soundcloud.com/dj-x/sets/promo", "https://soundcloud.com/dj-x/t"]);
    assert.strictEqual((await pl(u3)).data.url, "", "a short link can't lose its secret: it goes");
    assert.strictEqual((await pl(u2)).data.url, bSecret, "the other computer's stays (it shares it)");
    assert.deepStrictEqual(core.STATE.libraries.map((l) => l.url), [secret, bSecret, short], "this computer keeps every link");
    // a later edit here doesn't bring them back
    const L = core.STATE.libraries[0];
    L.playlist = { ...L.playlist, title: "Promo (renamed)", tracks: [...L.playlist.tracks, { id: 43, title: "T2", user: "u", pub_artist: null, dur: 120, url: "https://soundcloud.com/dj-x/t2/s-Qq1", art: "" }] };
    L.snap_at = Date.now();
    core.saveState();
    await E.sync.now(); await E.sync.now();
    const d = (await pl(u1)).data;
    assert.ok(!JSON.stringify(d).includes("/s-") && d.snapshot.playlist.title === "Promo (renamed)", JSON.stringify(d));
    // on another computer that had them: a link without its secret, or "" for a short link, never takes its own away
    assert.strictEqual(S.keepSecrets("https://soundcloud.com/dj-x/sets/promo", secret), secret);
    assert.strictEqual(S.keepSecrets("", short), short);
    assert.strictEqual(S.keepSecrets("", "https://soundcloud.com/dj-x/sets/promo"), "", "a link without a secret: \"\" is \"\"");
    // sharing again puts them back
    await E.sync.privateLinks({ accept: true });
    await E.sync.now();
    assert.deepStrictEqual([(await pl(u1)).data.url, (await pl(u3)).data.url], [secret, short]);
  } finally { E.restore(); }
});

test("machine id: sync waits on a computer whose hardware id differs from the one the data folder was made on, until the user answers", async () => {
  if (!store.hardwareKey()) return;   // an OS that gives none: nothing to compare
  const E = await lineageEngine("hwcopy", { 1001: "have" });
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    const id = E.sync.machineInfo().id;
    store.keepMachineId({ hostname: "Old-Mac.local", platform: process.platform, hw: "e".repeat(32) });   // the folder was made on other hardware
    let st = await E.sync.status();
    assert.deepStrictEqual([st.new_computer, E.sync.syncFolder()], [true, null], "the copy doesn't write as the other computer");
    assert.deepStrictEqual(st.new_computer_names, { was: "Old-Mac", now: E.sync.machineInfo().name }, "the question names both");
    st = await E.sync.newComputer({ is_new: true });
    assert.strictEqual(st.new_computer, false);
    assert.strictEqual(st.new_computer_names, undefined);
    assert.ok(E.sync.machineInfo().id !== id && E.sync.syncFolder() === E.dir, "a new id of its own; sync goes on");
  } finally { E.restore(); }
});
test("machine id: a computer whose network name changes is not asked about, and sync goes on", async () => {
  if (!store.hardwareKey()) return;   // an OS that gives none: the host name decides
  const E = await lineageEngine("renamed", { 1001: "have" });
  const real = os.hostname;
  try {
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    os.hostname = () => "renamed-by-the-network.home";
    await E.sync.now();
    const st = await E.sync.status();
    assert.deepStrictEqual([st.new_computer, st.new_computer_names, E.sync.syncFolder()], [false, undefined, E.dir]);
    assert.notStrictEqual(st.state, "error");
  } finally { os.hostname = real; E.restore(); }
});
test("machine id: with sync off nothing is asked, and switching it on with another computer's data takes a new id", async () => {
  if (!store.hardwareKey()) return;
  const E = await lineageEngine("hwoff", { 1001: "have" });
  try {
    const id = (await E.sync.status()).machine.id;
    store.keepMachineId({ hostname: "Old-Mac.local", platform: process.platform, hw: "e".repeat(32) });
    let st = await E.sync.status();
    assert.deepStrictEqual([st.new_computer, st.new_computer_names], [false, undefined]);
    st = await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    assert.notStrictEqual(st.machine.id, id, "a new id of its own");
    assert.deepStrictEqual([st.new_computer, E.sync.syncFolder()], [false, E.dir]);
  } finally { E.restore(); }
});
test("the merge and the join plan list the music folders without blocking (async, before the merge); what they find is listAudioKeys'", async () => {
  const E = await lineageEngine("list-async", {});
  const syncList = core.listAudioKeys, asyncList = core.listAudioKeysAsync;
  let syncCalls = 0, asyncCalls = 0;
  try {
    const music = tmpDir("list-music");
    for (const rel of ["a.mp3", "sub/b.mp3", "sub/deep/c.aiff", "sub/notes.txt", ".hidden.mp3"]) {
      fs.mkdirSync(path.dirname(path.join(music, rel)), { recursive: true });
      fs.writeFileSync(path.join(music, rel), Buffer.alloc(512, 1));
    }
    assert.deepStrictEqual((await asyncList(music, true)).sort(), syncList(music, true).sort());
    assert.deepStrictEqual((await asyncList(music, false)).sort(), syncList(music, false).sort());
    await core.collectionOp({ op: "add_root", dir: music });
    const R = core.collection().roots[0].uid;
    core.listAudioKeys = (...a) => { syncCalls++; return syncList(...a); };
    core.listAudioKeysAsync = (...a) => { asyncCalls++; return asyncList(...a); };
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    // another computer marked sub/b.mp3 "not on SoundCloud": found through the listing
    const O = U.newMachineUuid();
    const was = (await D.readDoc(E.dir, DOC.files)).env;
    const f = clone(was.data); f.f = { ...(f.f || {}), [`@${R}/sub/b.mp3`]: { no_sc: { at: 5 } } };
    await D.writeDoc(E.dir, D.makeEnvelope(DOC.files, f, { rev: was.rev + 1, writer: O, parents: D.parentsOf(was) }));
    await E.sync.now();
    assert.deepStrictEqual(core.STATE.no_sc?.["x:" + path.join(music, "sub", "b.mp3")], { at: 5 });
    assert.strictEqual(syncCalls, 0, "never the blocking listing");
    assert.ok(asyncCalls >= 1);
  } finally { core.listAudioKeys = syncList; core.listAudioKeysAsync = asyncList; E.restore(); }
  // the join plan's match counts too
  const J = await lineageEngine("list-async-join", {});
  try {
    const mine = path.join(tmpDir("list-join"), "Music");
    for (const rel of ["x.mp3", "y/z.mp3"]) { fs.mkdirSync(path.dirname(path.join(mine, rel)), { recursive: true }); fs.writeFileSync(path.join(mine, rel), Buffer.alloc(256, 2)); }
    await core.collectionOp({ op: "add_root", dir: mine });
    const A = U.newMachineUuid(), RU = "a1b2c3d4e5f60718";
    await folderOf(J.dir, A, { [DOC.collection]: { roots: { [RU]: { label: "Music" } }, playlists: {} },
                               [DOC.files]: { f: { [`@${RU}/x.mp3`]: { no_sc: { at: 1 } }, [`@${RU}/y/z.mp3`]: { no_sc: { at: 2 } }, [`@${RU}/gone.mp3`]: { no_sc: { at: 3 } } } } }, true);
    core.listAudioKeys = (...a) => { syncCalls++; return syncList(...a); };
    const plan = await J.sync.joinPlan({ folder: J.cloud });
    assert.deepStrictEqual(plan.roots.map((r) => [r.uid, r.proposed_path, r.match_count]), [[RU, mine, 2]]);
    assert.strictEqual(syncCalls, 0);
  } finally { core.listAudioKeys = syncList; J.restore(); }
});
test("a save that changes nothing leaves sync quiet (every scan ends with one; while a folder can't be watched every view scans): only a save that wrote something is a change to push", async () => {
  const E = await lineageEngine("quiet-save", { 1001: "have" });
  try {
    const music = tmpDir("quiet-music");
    fs.writeFileSync(path.join(music, "a.mp3"), Buffer.alloc(2048, 3));
    await core.collectionOp({ op: "add_root", dir: music });
    await E.sync.enable({ folder: E.cloud, scope: { settings: true, playlists: true, files: true }, private_links: "declined" });
    core.collDirty();
    await core.collectionFiles();   // the first scan: the file's probe goes into the cache (a change)
    await E.sync.now();
    const quiet = async (why) => { const st = await E.sync.status(); assert.deepStrictEqual([st.state, st.pending], ["synced", false], why); };
    await quiet("synced to begin with");
    core.saveState();
    await quiet("a save that wrote nothing");
    for (let i = 0; i < 3; i++) { core.collDirty(); await core.collectionFiles(); }
    await quiet("scans that found nothing new");
    setOverride("1002", "missing");
    const st = await E.sync.status();
    assert.deepStrictEqual([st.state, st.pending], ["syncing", true], "a save that wrote something is pending");
  } finally { E.restore(); }
});

// ---------------- data an older DJ HQ left behind ----------------

test("data of a DJ HQ that had Do everything loads, unused", async () => {
  const config = require("../dist/config");
  core.shutdown();
  const data = tmpDir("older-data"), music = tmpDir("older-music"), inbox = tmpDir("older-inbox");
  const old = { on: true, pn_app: "/Applications/PN.app", mik_app: "/Applications/MIK.app", mik_db: "/tmp/Collection.mikdb", rb_xml: "/tmp/rekordbox.xml",
                steps: { pn: true, mik: false, xml: true }, close_apps: false, press_start: true, include_pending: true,
                pn_mode: "replace", pn_mode_at: 1, pn_replace_confirmed: true };
  core.init(data, false);
  await core.collectionOp({ op: "add_root", dir: music });
  core.STATE.libraries = [{ id: "lib1", dir: "", url: "https://soundcloud.com/dj-x/sets/old",
    playlist: { title: "Old", url: "https://soundcloud.com/dj-x/sets/old",
                tracks: [{ id: 42, title: "T", user: "u", pub_artist: null, dur: 100, url: "https://soundcloud.com/dj-x/t", art: "" }] } }];
  core.STATE.active = "lib1";
  core.ensureUids(core.STATE);
  core.STATE.settings = { auto_move: true, do_all: clone(old) };
  core.saveState();
  core.shutdown();
  // a job the older version took for a running one: its start rewrote the file as interrupted
  const job = path.join(data, "pipeline.json"), fileSteps = ["move", "tag", "pn", "mik", "xml"];
  const at = (id) => ({ state: id === "tag" ? "running" : "pending" });
  const jobText = JSON.stringify({ id: "j1", version: 1, created: 1, updated: 2, lib: "lib1", status: "running", step: "tag",
    steps: [...fileSteps, "finish"].map((id) => ({ id, ...at(id) })),
    items: [{ n: 1, label: "u - T", source: null, key: null, path: null, track_id: 42,
              steps: Object.fromEntries(fileSteps.map((id) => [id, at(id)])) }],
    messages: [], options: { include_pending: false } }, null, 1);
  fs.writeFileSync(job, jobText);

  // the server starts on it: the job file is left as it is, and nothing of the old settings shows
  const { startServer } = require("../dist/server"), sync = require("../dist/sync"), watch = require("../dist/watch");
  const rbDb = process.env.DJHQ_RB_DB;
  process.env.DJHQ_RB_DB = path.join(tmpDir("older-rekordbox"), "master.db");   // none there
  const server = await startServer({ dataDir: data, port: 0, packaged: false });
  try {
    assert.strictEqual(fs.readFileSync(job, "utf8"), jobText);
    const got = core.getSettings();
    assert.strictEqual(got.auto_move, true);
    assert.deepStrictEqual(Object.keys(got).filter((k) => k.startsWith("do_all")), []);
  } finally {
    server.close(); sync.stop(); watch.stop();
    if (rbDb === undefined) delete process.env.DJHQ_RB_DB; else process.env.DJHQ_RB_DB = rbDb;
  }

  // an old page's patch: its other fields apply, do_all stays as it was stored
  await core.setSettings({ do_all: { on: false }, refresh_min: 30 });
  assert.strictEqual(core.getSettings().refresh_min, 30);
  core.shutdown();
  core.init(data, false);
  assert.deepStrictEqual(core.STATE.settings.do_all, old);

  // never written out again
  const doc = config.buildExport({});
  assert.ok(!("do_all" in doc.machine), JSON.stringify(doc.machine));

  // a configuration file of an older DJ HQ: the folder is taken, the rest ignored
  const plan = config.plan(JSON.stringify({ ...doc, machine: { inbox_dir: inbox, do_all: { ...old, on: false } } }));
  assert.deepStrictEqual(plan.machine, { inbox_dir: inbox, same_platform: true });
  await config.apply({ plan: plan.plan, roots: [music], confirm_replace: true, machine: true });
  assert.strictEqual(core.STATE.inbox_dir, path.resolve(inbox));
  // (an import changes only what the file carries: this computer's stored value stays as it was, the file's is not taken)
  assert.deepStrictEqual(core.STATE.settings.do_all, old);
  assert.strictEqual(fs.readFileSync(job, "utf8"), jobText);
});

// ---------------- configuration files: playlists without folders, folders without playlists ----------------

const PL_TRACK = { id: 42, title: "T", user: "u", pub_artist: null, dur: 100, url: "https://soundcloud.com/dj-x/t", art: "" };
const PL_LIB = (id) => ({ id, dir: "", url: "https://soundcloud.com/dj-x/sets/" + id, playlist: { title: id, url: "https://soundcloud.com/dj-x/sets/" + id, tracks: [{ ...PL_TRACK }] } });

test("a configuration with playlists and no music folders exports and imports (the wizard skipped the folders)", async () => {
  const config = require("../dist/config");
  core.shutdown();
  core.init(tmpDir("zero-roots-src"), false);
  core.STATE.libraries = [PL_LIB("lib1")];
  core.STATE.active = "lib1";
  core.ensureUids(core.STATE);
  core.saveState();
  const text = JSON.stringify(config.buildExport({}));
  assert.deepStrictEqual(JSON.parse(text).collection.roots, []);
  const read = config.readConfig(text);
  assert.strictEqual(read.libs.length, 1);
  assert.strictEqual(read.roots.length, 0);
  // another computer, with a music folder of its own: the playlist comes, the folder stays
  core.shutdown();
  const music = tmpDir("zero-roots-music");
  core.init(tmpDir("zero-roots-dst"), false);
  await core.collectionOp({ op: "add_root", dir: music });
  const plan = config.plan(text);
  assert.strictEqual(plan.v2, true);
  assert.deepStrictEqual(plan.roots, []);
  assert.deepStrictEqual(plan.current_roots.map((r) => r.path), [path.resolve(music)]);
  await config.apply({ plan: plan.plan, roots: [], confirm_replace: true });
  assert.deepStrictEqual(core.STATE.libraries.map((l) => l.id), ["lib1"]);
  assert.deepStrictEqual(core.STATE.collection.roots.map((r) => r.path), [path.resolve(music)], "the folder of this computer is kept");
  // a file with neither playlists nor folders is no configuration
  const empty = JSON.parse(text); empty.libraries = [];
  assert.throws(() => config.readConfig(JSON.stringify(empty)), (e) => e.code === "config_invalid");
});

test("a configuration of folders only keeps the folders of this computer: it adds, and says what stays", async () => {
  const config = require("../dist/config");
  core.shutdown();
  const theirs = tmpDir("coll-only-theirs"), same = tmpDir("coll-only-same");
  core.init(tmpDir("coll-only-src"), false);
  await core.collectionOp({ op: "add_root", dir: theirs });
  await core.collectionOp({ op: "add_root", dir: same });
  const text = JSON.stringify(config.buildExport({}));
  assert.strictEqual(JSON.parse(text).libraries.length, 0);
  core.shutdown();
  // this computer: a playlist, one folder of its own, and the folder the file also names
  const mine = tmpDir("coll-only-mine"), theirsHere = tmpDir("coll-only-theirs-here");
  core.init(tmpDir("coll-only-dst"), false);
  await core.collectionOp({ op: "add_root", dir: mine });
  await core.collectionOp({ op: "add_root", dir: same });
  core.STATE.libraries = [PL_LIB("lib1")];
  core.STATE.active = "lib1";
  core.ensureUids(core.STATE);
  core.saveState();
  const plan = config.plan(text);
  assert.deepStrictEqual(plan.current_roots.map((r) => [r.path, r.at >= 0]), [[path.resolve(mine), false], [path.resolve(same), true]],
    "the plan says which of this computer's folders the file's folders replace");
  const view = await config.apply({ plan: plan.plan, roots: [theirsHere, same] });
  const roots = core.STATE.collection.roots.map((r) => r.path).sort();
  assert.deepStrictEqual(roots, [path.resolve(mine), path.resolve(same), path.resolve(theirsHere)].sort(), "no folder is lost, none is twice");
  assert.deepStrictEqual(view.import_report.roots_kept, [path.resolve(mine)]);
  assert.deepStrictEqual(core.STATE.libraries.map((l) => l.id), ["lib1"], "the playlists are not touched");
  // a chosen folder that overlaps a folder that stays is refused with its name, nothing changes
  core.shutdown();
  const inner = path.join(mine, "inner"); fs.mkdirSync(inner);
  core.init(tmpDir("coll-only-dst2"), false);
  await core.collectionOp({ op: "add_root", dir: mine });
  const plan2 = config.plan(text);
  await assert.rejects(() => config.apply({ plan: plan2.plan, roots: [inner, same] }), (e) => e.code === "folder_twice");
  assert.deepStrictEqual(core.STATE.collection.roots.map((r) => r.path), [path.resolve(mine)]);
});

test("a configuration that keeps this computer's folders keeps their ids: Restore originals of an older original never writes into another folder", async () => {
  const config = require("../dist/config"), ffmpeg = require("ffmpeg-static");
  const wav = (file, f, bits = 16) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${f}:d=1`, "-c:a", `pcm_s${bits}le`, "-ar", "44100", file]);
    return fs.readFileSync(file);
  };
  core.shutdown();
  const a = tmpDir("ids-a"), b = tmpDir("ids-b");
  core.init(tmpDir("ids-src"), false);
  await core.collectionOp({ op: "add_root", dir: a });
  const text = JSON.stringify(config.buildExport({}));   // names the folder A only
  core.shutdown();
  // this computer watches A and B; an older original was kept for a file of A (its key names the root's id)
  const data = tmpDir("ids-dst");
  core.init(data, false);
  await core.collectionOp({ op: "add_root", dir: a });
  await core.collectionOp({ op: "add_root", dir: b });
  const [ra, rb] = core.STATE.collection.roots.map((r) => r.id);
  core.STATE.libraries = [PL_LIB("lib1")];
  core.STATE.active = "lib1";
  core.ensureUids(core.STATE);
  const original = wav(path.join(data, "originals", "lib1", "@" + ra, "x.wav"), 440, 24);
  const inA = path.join(a, "x.wav"), inB = path.join(b, "x.wav");
  const convertedA = wav(inA, 330); const otherInB = wav(inB, 550);
  core.STATE.backups_of = { lib1: { files: { [inA]: stampOf(inA) } } };
  core.saveState();
  const plan = config.plan(text);
  await config.apply({ plan: plan.plan, roots: [a], confirm_replace: true });
  const roots = core.STATE.collection.roots;
  assert.deepStrictEqual(roots.map((r) => [r.id, r.path]), [[ra, path.resolve(a)], [rb, path.resolve(b)]], "every folder keeps its id and place");
  assert.deepStrictEqual(core.STATE.libraries.map((l) => l.id), ["lib1"]);
  await core.restoreAll();
  assert.ok(fs.readFileSync(inB).equals(otherInB), "the recording in the other folder is as it was");
  assert.ok(fs.readFileSync(inA).equals(original), "the original went back to the folder it was kept for");
  assert.ok(fs.readFileSync(path.join(data, "originals", "lib1", "replaced", "x.wav")).equals(convertedA), "what it replaced is the file of its own folder");
  // a folder that is new here gets an id none of the folders has
  core.shutdown();
  const c = tmpDir("ids-c");
  core.init(tmpDir("ids-dst2"), false);
  await core.collectionOp({ op: "add_root", dir: b });
  const [r1] = core.STATE.collection.roots.map((r) => r.id);
  const plan2 = config.plan(text);
  await config.apply({ plan: plan2.plan, roots: [c], confirm_replace: true });
  assert.deepStrictEqual(core.STATE.collection.roots.map((r) => [r.id, r.path]), [[r1, path.resolve(b)], ["r2", path.resolve(c)]]);
});

test("a configuration's folder inside a folder this computer watches without subfolders imports, as the app's own rule says", async () => {
  const config = require("../dist/config");
  core.shutdown();
  const music = tmpDir("nest-music"), house = path.join(music, "House"), deep = path.join(music, "Deep");
  fs.mkdirSync(house); fs.mkdirSync(deep);
  core.init(tmpDir("nest-src"), false);
  await core.collectionOp({ op: "add_root", dir: house });
  const text = JSON.stringify(config.buildExport({}));
  core.shutdown();
  core.init(tmpDir("nest-dst"), false);
  await core.collectionOp({ op: "add_root", dir: music, subfolders: false });
  const [mine] = core.STATE.collection.roots;
  let plan = config.plan(text);
  await config.apply({ plan: plan.plan, roots: [house], confirm_replace: true });
  assert.deepStrictEqual(core.STATE.collection.roots.map((r) => [r.id, r.path, !!r.subfolders]), [[mine.id, path.resolve(music), false], ["r2", path.resolve(house), true]],
    "both are roots: the one kept without subfolders and the chosen one");
  // the same folder around a folder that stays imports too (the app lists a file once)
  core.shutdown();
  core.init(tmpDir("nest-dst2"), false);
  await core.collectionOp({ op: "add_root", dir: deep });
  plan = config.plan(JSON.stringify(Object.assign(JSON.parse(text), {})));
  await config.apply({ plan: plan.plan, roots: [music], confirm_replace: true });
  assert.strictEqual(core.STATE.collection.roots.length, 2);
  // inside a folder that scans its subfolders it is still refused: the files would be listed twice
  core.shutdown();
  core.init(tmpDir("nest-dst3"), false);
  await core.collectionOp({ op: "add_root", dir: music });
  plan = config.plan(text);
  await assert.rejects(() => config.apply({ plan: plan.plan, roots: [house], confirm_replace: true }), (e) => e.code === "folder_twice");
  assert.deepStrictEqual(core.STATE.collection.roots.map((r) => r.path), [path.resolve(music)]);
});

test("the join preview does not count the SoundCloud switch: the first merge takes the folder's value", () => {
  const lf = S.flatDoc(DOC.settings, { settings: { sc_enabled: true, auto_move: true } }), rf = S.flatDoc(DOC.settings, { settings: { sc_enabled: false, auto_move: true } });
  const n = (l, r) => S.mergeDoc(DOC.settings, null, l, r, { applicable: () => true }).conflicts.length;
  assert.ok(n(lf, rf) >= 1, "the plain merge would ask");
  S.folderScSwitch(DOC.settings, lf, rf);
  assert.strictEqual(n(lf, rf), 0);
  const size = lf.size;
  S.folderScSwitch(DOC.collection, lf, rf);   // other documents are not touched
  assert.strictEqual(lf.size, size);
});

test("Fix cues takes the XML Mixed In Key names, also when rekordbox's settings name it too", async () => {
  const cp = require("child_process"), { cueFixRoute } = require("../dist/cuefix");
  const home = tmpDir("mik-home"), music = tmpDir("mik-xml");
  const other = path.join(music, "other.xml"), mine = path.join(music, "mine.xml");
  for (const f of [other, mine]) fs.writeFileSync(f, "<DJ_PLAYLISTS/>");
  // two rekordbox settings folders: the one looked at first names another file
  for (const [dir, file] of [["rekordbox6", other], ["rekordbox", mine]]) {
    const d = path.join(home, "Library", "Application Support", "Pioneer", dir);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "rekordbox3.settings"), `<PROPERTIES><VALUE name="bridgeImportedLibraryFile" val="${file}"/></PROPERTIES>`);
  }
  // the macOS lookup on every system, in a home of its own, with a stand-in for the preferences
  const platform = Object.getOwnPropertyDescriptor(process, "platform"), execFile = cp.execFile;
  const env = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  let pref = mine;
  // (this home has no analysis files, so the error names the file that was chosen)
  const chosen = (file) => assert.rejects(cueFixRoute(false), (e) => {
    assert.deepStrictEqual([e.code, e.vars && e.vars.path], ["cue_no_rekordbox", file]);
    return true;
  });
  try {
    Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
    process.env.HOME = process.env.USERPROFILE = home;
    cp.execFile = (cmd, args, opts, done) => done(pref ? null : new Error("no such preference"), pref + "\n");
    await chosen(mine);
    pref = "";
    await chosen(other);
  } finally {
    Object.defineProperty(process, "platform", platform);
    cp.execFile = execFile;
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

// ---------------- a playlist of another source (YouTube) stays on this computer ----------------

const YT = "youtube:aaaaaaaaaa1";
const withYoutube = (m) => {
  m.st.libraries.push({ id: "lib3", uid: L3, dir: "", url: "https://www.youtube.com/playlist?list=PLmadeup", source: "youtube", snap_at: 1000,
    playlist: { title: "Made-up YouTube list", url: "https://www.youtube.com/playlist?list=PLmadeup", tracks: [
      { id: YT, title: "Made-up", user: "Chan", pub_artist: null, dur: 200, url: "https://www.youtube.com/watch?v=aaaaaaaaaa1", art: "https://i.ytimg.com/vi/aaaaaaaaaa1/mqdefault.jpg", added: 5 }] } });
  m.st.assigned[YT] = "/Users/a/Music/Techno/Artist - Track.wav";
  m.st.found["x:/Users/a/Music/Dup/Same.mp3"] = { id: YT, url: "https://www.youtube.com/watch?v=aaaaaaaaaa1", title: "Made-up", user: "Chan", dur: 200 };
  return m;
};
const noYoutube = (folder) => { for (const [doc, data] of folder) assert.ok(!/youtube/i.test(JSON.stringify(data)), doc + " names YouTube: " + JSON.stringify(data).slice(0, 200)); };

test("sources: no document of the sync folder names a YouTube playlist, its tracks or the records of them", () => {
  const A = withYoutube(A0()), folder = new Map();
  const r = syncRound(A, folder);
  assert.deepStrictEqual(r.conflicts, []);
  assert.ok(!r.published.includes(D.playlistDoc(L3)));
  assert.deepStrictEqual(Object.keys(folder.get(DOC.collection).playlists).sort(), [L1, L2]);
  noYoutube(folder);
  const ctx = { platform: "darwin", roots: S.localRoots(A.st), aliases: A.aliases, includePrivateLinks: true, info: () => null };
  noYoutube(S.encodeAll(A.st, A.prefs, ctx).docs);
});

test("sources: a 4.0 computer's documents are applied and this computer's YouTube playlist stays with its records", () => {
  const first = A0(), folder = new Map();
  syncRound(first, folder);   // a 4.0 computer, which knows no YouTube
  const A = withYoutube(A0());
  const before = JSON.stringify(A.st.libraries.find((l) => l.source === "youtube"));
  const r = syncRound(A, folder);
  assert.deepStrictEqual(r.conflicts, []);
  assert.strictEqual(JSON.stringify(A.st.libraries.find((l) => l.source === "youtube")), before, "the YouTube playlist is as it was");
  assert.strictEqual(A.st.assigned[YT], "/Users/a/Music/Techno/Artist - Track.wav");
  assert.deepStrictEqual(A.st.libraries.map((l) => l.id), ["lib1", "lib2", "lib3"]);
  noYoutube(folder);
  syncRound(A, folder);   // and again: nothing changes
  assert.deepStrictEqual(A.st.libraries.map((l) => l.id), ["lib1", "lib2", "lib3"]);
  noYoutube(folder);
});

test("sources: the cue template chosen for a YouTube playlist is not shared and survives a peer's change of the others", () => {
  const A = withYoutube(A0()), folder = new Map();
  A.st.settings.cue_template_libs = { [L1]: "tpla", [L3]: "tplyt" };
  const r = syncRound(A, folder);
  assert.deepStrictEqual(r.conflicts, []);
  assert.deepStrictEqual(folder.get(DOC.settings).settings.cue_template_libs, { [L1]: "tpla" });
  noYoutube(folder);
  assert.ok(!JSON.stringify(folder.get(DOC.settings)).includes(L3), "the playlist's uid is not in the settings document");
  // a peer changes the shared ones: this computer takes that and keeps its own choice
  const remote = clone(folder.get(DOC.settings));
  remote.settings.cue_template_libs = { [L1]: "tplb" };
  folder.set(DOC.settings, remote);
  const again = syncRound(A, folder);
  assert.deepStrictEqual(again.conflicts, []);
  assert.deepStrictEqual(A.st.settings.cue_template_libs, { [L1]: "tplb", [L3]: "tplyt" });
  // and a peer that drops all of them leaves it as well
  const none = clone(folder.get(DOC.settings));
  delete none.settings.cue_template_libs;
  folder.set(DOC.settings, none);
  syncRound(A, folder);
  assert.deepStrictEqual(A.st.settings.cue_template_libs, { [L3]: "tplyt" });
});

test("sources: an import into another folder carries the pin of a YouTube track to the new place", async () => {
  const config = require("../dist/config");
  const { execFileSync } = require("child_process");
  const ffmpeg = require("ffmpeg-static");
  const wav = (dir, name) => execFileSync(ffmpeg, ["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=440:d=2", "-y", path.join(dir, name)]);
  core.shutdown();
  core.init(tmpDir("yt-move"), false);
  const from = tmpDir("yt-move-from"), to = tmpDir("yt-move-to");
  fs.mkdirSync(path.join(to, "Sorted"));   // the new folder is laid out differently: the files are one level down
  for (const d of [from, path.join(to, "Sorted")]) { wav(d, "Mira Vale - Glasshouse.wav"); wav(d, "Kora Lind - Paper Moon.wav"); }
  core.STATE.collection = { roots: [{ id: "r1", uid: "aaaaaaaaaaaa0001", path: from, subfolders: true }] };
  core.STATE.libraries = [PL_LIB("lib1"), { id: "lib2", dir: "", url: "https://www.youtube.com/playlist?list=PLmadeup", source: "youtube",
    playlist: { title: "yt", url: "https://www.youtube.com/playlist?list=PLmadeup", tracks: [{ id: YT, title: "Glasshouse", user: "Mira Vale", pub_artist: null, dur: 2, url: "https://www.youtube.com/watch?v=aaaaaaaaaa1", art: "" }] } }];
  core.STATE.active = "lib1";
  core.STATE.assigned = { "42": path.join(from, "Kora Lind - Paper Moon.wav"), [YT]: path.join(from, "Mira Vale - Glasshouse.wav") };
  core.STATE.by_hand = { [YT]: true };
  core.ensureUids(core.STATE);
  core.saveState();
  const plan = config.plan(JSON.stringify(config.buildExport({})));
  core.STATE.collection.roots[0].uid = "bbbbbbbbbbbb0002";   // this computer's folder is another one than the file's (as when the file comes from another computer)
  await config.apply({ plan: plan.plan, roots: [to], confirm_replace: true });
  assert.strictEqual(core.STATE.assigned["42"], path.join(to, "Sorted", "Kora Lind - Paper Moon.wav"), "the SoundCloud pin follows the folder");
  assert.strictEqual(core.STATE.assigned[YT], path.join(to, "Sorted", "Mira Vale - Glasshouse.wav"), "so does the YouTube pin");
  assert.strictEqual(core.STATE.by_hand[YT], true);
});

test("sources: a configuration export holds no YouTube playlist, and an import keeps this computer's", async () => {
  const config = require("../dist/config");
  core.shutdown();
  core.init(tmpDir("yt-export"), false);
  const music = tmpDir("yt-export-music");
  core.STATE.libraries = [PL_LIB("lib1"), { id: "lib2", dir: "", url: "https://www.youtube.com/playlist?list=PLmadeup", source: "youtube",
    playlist: { title: "yt", url: "https://www.youtube.com/playlist?list=PLmadeup", tracks: [{ id: YT, title: "Made-up", user: "Chan", pub_artist: null, dur: 200, url: "https://www.youtube.com/watch?v=aaaaaaaaaa1", art: "" }] } }];
  core.STATE.active = "lib1";
  core.STATE.assigned[YT] = path.join(music, "a.wav");
  core.ensureUids(core.STATE);
  core.saveState();
  const doc = config.buildExport({});
  assert.ok(!/youtube/i.test(JSON.stringify(doc)), JSON.stringify(doc).slice(0, 300));
  assert.deepStrictEqual(config.exportInfo().libraries.map((l) => l.id), ["lib1"]);
  const plan = config.plan(JSON.stringify(doc));
  assert.ok(!/youtube/i.test(JSON.stringify(plan.replaces || [])), "the YouTube playlist is not among those the import replaces");
  await config.apply({ plan: plan.plan, roots: [music], confirm_replace: true });
  const kept = core.STATE.libraries.find((l) => l.source === "youtube");
  assert.ok(kept && kept.playlist.tracks[0].id === YT, "the YouTube playlist is still here after the import");
  assert.strictEqual(core.STATE.assigned[YT], path.join(music, "a.wav"));
});

// ---------------- a TIDAL playlist stays on this computer too ----------------

const TD = "tidal:1234567890123456789012";
const L4 = "4444444444444444";
const TD_URL = "https://tidal.com/browse/playlist/9d1f0c6e-0a52-4b61-8c4e-2f2a1b0c0001";
const withTidal = (m) => {
  m.st.libraries.push({ id: "lib4", uid: L4, dir: "", url: TD_URL, source: "tidal", snap_at: 1000,
    playlist: { title: "Made-up TIDAL list", url: TD_URL, tracks: [
      { id: TD, title: "Made-up", user: "Kora Lind", pub_artist: "Kora Lind", dur: 200, url: "https://tidal.com/browse/track/1234567890123456789012", art: "https://resources.example.test/x/320x320.jpg", added: 5 }] } });
  m.st.assigned[TD] = "/Users/a/Music/Techno/Artist - Track.wav";
  m.st.by_hand[TD] = true;
  return m;
};
const noTidal = (folder) => { for (const [doc, data] of folder) assert.ok(!/tidal/i.test(JSON.stringify(data)), doc + " names TIDAL: " + JSON.stringify(data).slice(0, 200)); };

test("sources: no document of the sync folder names a TIDAL playlist, its tracks or the records of them", () => {
  const A = withTidal(A0()), folder = new Map();
  A.st.settings.cue_template_libs = { [L1]: "tpla", [L4]: "tpltd" };
  const r = syncRound(A, folder);
  assert.deepStrictEqual(r.conflicts, []);
  assert.ok(!r.published.includes(D.playlistDoc(L4)));
  assert.deepStrictEqual(Object.keys(folder.get(DOC.collection).playlists).sort(), [L1, L2]);
  assert.deepStrictEqual(folder.get(DOC.settings).settings.cue_template_libs, { [L1]: "tpla" });
  noTidal(folder);
  const ctx = { platform: "darwin", roots: S.localRoots(A.st), aliases: A.aliases, includePrivateLinks: true, info: () => null };
  noTidal(S.encodeAll(A.st, A.prefs, ctx).docs);
});

test("sources: a peer's documents are applied and this computer's TIDAL playlist stays with its rows and manual files", () => {
  const first = A0(), folder = new Map();
  syncRound(first, folder);
  const A = withTidal(A0());
  const before = JSON.stringify([A.st.libraries.find((l) => l.source === "tidal"), A.st.assigned[TD], A.st.by_hand[TD]]);
  const r = syncRound(A, folder);
  assert.deepStrictEqual(r.conflicts, []);
  assert.strictEqual(JSON.stringify([A.st.libraries.find((l) => l.source === "tidal"), A.st.assigned[TD], A.st.by_hand[TD]]), before, "the TIDAL playlist is as it was");
  assert.deepStrictEqual(A.st.libraries.map((l) => l.id), ["lib1", "lib2", "lib4"]);
  noTidal(folder);
  syncRound(A, folder);
  assert.deepStrictEqual(A.st.libraries.map((l) => l.id), ["lib1", "lib2", "lib4"]);
  noTidal(folder);
});

test("sources: a configuration export holds no TIDAL playlist, and an import keeps this computer's with its manual files", async () => {
  const config = require("../dist/config");
  core.shutdown();
  core.init(tmpDir("td-export"), false);
  const music = tmpDir("td-export-music");
  core.STATE.libraries = [PL_LIB("lib1"), { id: "lib2", dir: "", url: TD_URL, source: "tidal",
    playlist: { title: "td", url: TD_URL, tracks: [{ id: TD, title: "Made-up", user: "Kora Lind", pub_artist: "Kora Lind", dur: 200, url: "https://tidal.com/browse/track/1234567890123456789012", art: "" }] } }];
  core.STATE.active = "lib1";
  core.STATE.assigned[TD] = path.join(music, "a.wav");
  core.ensureUids(core.STATE);
  core.saveState();
  const doc = config.buildExport({});
  assert.ok(!/tidal/i.test(JSON.stringify(doc)), JSON.stringify(doc).slice(0, 300));
  assert.deepStrictEqual(config.exportInfo().libraries.map((l) => l.id), ["lib1"]);
  const plan = config.plan(JSON.stringify(doc));
  assert.ok(!/tidal/i.test(JSON.stringify(plan.replaces || [])), "the TIDAL playlist is not among those the import replaces");
  await config.apply({ plan: plan.plan, roots: [music], confirm_replace: true });
  const kept = core.STATE.libraries.find((l) => l.source === "tidal");
  assert.ok(kept && kept.playlist.tracks[0].id === TD, "the TIDAL playlist is still here after the import");
  assert.strictEqual(core.STATE.assigned[TD], path.join(music, "a.wav"));
});

(async () => {
  let passed = 0, failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  try { core.shutdown(); } catch {}
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { console.log("(temp folder left: " + TMP + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
