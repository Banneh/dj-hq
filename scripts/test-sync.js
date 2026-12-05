/* Offline checks of the cloud-folder sync core: the three-way merge (src/syncmerge.ts), the
 * sync folder's files and documents (src/syncdir.ts), the codec and the resolver
 * (src/syncdocs.ts), cloud folder detection (src/cloudroots.ts), this computer's id (store.ts)
 * and the uids of music folders and playlists.
 *
 *   npm run test:sync
 *
 * Everything runs in temp folders and on made-up states, paths and listings: no music file is
 * read, no real data folder, rekordbox database or cloud folder is touched. Other OSes' paths
 * and cloud folders are played through an in-memory file system (memFs). */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const core = require("../dist/core");
const store = require("../dist/store");
const M = require("../dist/syncmerge");
const D = require("../dist/syncdir");
const S = require("../dist/syncdocs");
const C = require("../dist/cloudroots");
const U = require("../dist/uid");

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-sync-test-"));
let tmpN = 0;
const tmpDir = (name) => { const d = path.join(TMP, `${++tmpN}-${name}`); fs.mkdirSync(d, { recursive: true }); return d; };
const clone = (v) => JSON.parse(JSON.stringify(v));
const DOC = D.DOC;

/** An in-memory file system (syncdir.SyncFs), POSIX or Windows flavour. Entries: path -> text
 *  (a file), {dir: true}, or {size, blocks, noBlocks, content, hang, hangStat}. `caseless`: names
 *  compare without case (Windows always; macOS by default); `keepCase`: a rename that changes
 *  only the case keeps the old spelling (some file systems do). */
function memFs(entries = {}, { win = false, caseless = false } = {}) {
  const P = win ? path.win32 : path.posix;
  const key = (p) => { let s = P.resolve(p); if (s.length > P.parse(s).root.length) s = s.replace(/[\\/]+$/, ""); return win || caseless ? s.toLowerCase() : s; };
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
test("cloudroots: Linux defaults and Insync accounts; DJHQ_CLOUD_ROOTS only when not packaged", async () => {
  const f = memFs({
    "/home/jan/.dropbox/info.json": JSON.stringify({ personal: { path: "/home/jan/Dropbox" } }), "/home/jan/Dropbox": dirE,
    "/home/jan/Insync/jan@example.com/Google Drive": dirE, "/home/jan/Insync/jan@example.com/OneDrive": dirE, "/home/jan/Nextcloud": dirE,
  });
  const list = await C.candidates({ platform: "linux", home: "/home/jan", env: {}, fs: f });
  assert.deepStrictEqual(short(list), ["dropbox /home/jan/Dropbox", "gdrive /home/jan/Insync/jan@example.com/Google Drive",
    "nextcloud /home/jan/Nextcloud", "onedrive /home/jan/Insync/jan@example.com/OneDrive"]);
  const env = { DJHQ_CLOUD_ROOTS: JSON.stringify([{ provider: "gdrive", path: "/tmp/fake-drive" }]) };
  assert.deepStrictEqual(short(await C.candidates({ platform: "linux", home: "/home/jan", env, fs: f, packaged: false })), ["gdrive /tmp/fake-drive"]);
  assert.strictEqual((await C.candidates({ platform: "linux", home: "/home/jan", env, fs: f })).length, 4, "a packaged app ignores it");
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
  assert.strictEqual(code("/run/user/1000/gvfs/google-drive:host=x/DJ HQ Sync", { ...o, platform: "linux" }), "sync_folder_gvfs");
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

const pl = (title, ids) => ({ title, url: "https://soundcloud.com/dj/sets/" + title, tracks: ids.map((id) => (
  { id, title: "T" + id, user: "U", pub_artist: null, dur: 200, url: "https://soundcloud.com/u/t" + id, art: "" })) });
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
  const resolved = S.resolveKeys(S.keysIn([[DOC.tracks, folder.get(DOC.tracks) || {}], [DOC.files, folder.get(DOC.files) || {}]]),
    { platform: m.platform, roots: ctx0.roots, list: (r) => m.files[r.uid] || [], hints: S.hintsOf(folder.get(DOC.files)), info: ctx0.info, aliases: m.aliases });
  const step = (doc) => {
    const ctx = ctxOf(m);
    const enc = S.encodeAll(m.st, m.prefs, ctx, m.bases);
    const remote = folder.has(doc) ? clone(folder.get(doc)) : null;
    const env = { ...ctx, resolved, origins: enc.origins, isDir: (p) => m.dirs.has(p), playlistData: (u) => folder.get(D.playlistDoc(u)) || null };
    const r = S.reconcileDoc({ doc, st: m.st, prefs: m.prefs, base: m.bases.get(doc) || null, local: clone(enc.docs.get(doc) || {}), remote,
      carry: m.carry.get(doc), resolutions: o.resolutions?.[doc], env });
    if (r.apply.prefs) for (const [k, v] of Object.entries(r.apply.prefs)) if (v === undefined) delete m.prefs[k]; else m.prefs[k] = v;
    if (r.publish) { S.validateDoc(doc, r.publish); folder.set(doc, clone(r.publish)); out.published.push(doc); }
    m.bases.set(doc, clone(r.base)); m.carry.set(doc, r.carry);
    out.conflicts.push(...r.conflicts.map((c) => ({ doc, ...c })));
    out.refused.push(...r.apply.refused.map((k) => doc + " " + k));
    out.applied.push(...r.apply.applied.map((k) => doc + " " + k));
  };
  step(DOC.settings); step(DOC.collection);
  for (const l of m.st.libraries) if (U.isUid(l.uid)) step(D.playlistDoc(l.uid));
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
                rekordbox: { on: true }, do_all: { on: true, pn_app: "/Applications/PN.app" }, cue_autosave: true },
    device: "cdj-3000",
    collection: { move_target: "/Users/a/Music/Techno" },
    inbox_dir: "/Users/a/Downloads/dj",
  },
  prefs: { theme: "dark", lang: "pl", keys: { "cue.loop": "Meta+KeyL" }, newsSeen: "3.7.6", setupDone: true },
});
const B0 = () => machine("B", "win32", {
  roots: [{ uid: R1, path: "C:\\Users\\b\\Muzyka" }, { uid: R2, path: "D:\\Other" }],
  files: { [R1]: ["Artist - Track.wav", "other song.mp3"], [R2]: ["x/Same.mp3", "y/Same.mp3"] },
  info: { "D:\\Other\\x\\Same.mp3": { size: 2000, dur: 120 }, "D:\\Other\\y\\Same.mp3": { size: 1000, dur: 100 } },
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
  for (const local of ["/Users/a", "rekordbox", "do_all", "newsSeen", "setupDone", "cue_autosave", "dl_origin", "history", "lib1:1", "Downloads"])
    assert.ok(!all.includes(local), local + " must not be in the documents");
  const again = syncRound(A, folder);
  assert.deepStrictEqual([again.published, again.conflicts], [[], []], "nothing changed: nothing written");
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
  assert.strictEqual(st.found["x:D:\\Other\\y\\Same.mp3"].id, 11, "the hint told the two Same.mp3 apart");
  assert.strictEqual(st.found["x:D:\\Other\\x\\Same.mp3"].id, 12);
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
test("codec: of two playlist snapshots the newer read wins, without asking", () => {
  const { A, B, folder } = joined();
  A.st.libraries[0].playlist = pl("one", [1, 2, 4]); A.st.libraries[0].snap_at = 3000;
  B.st.libraries[0].playlist = pl("one", [1, 2, 5]); B.st.libraries[0].snap_at = 2500;
  syncRound(A, folder);
  const rb = syncRound(B, folder);
  assert.deepStrictEqual(rb.conflicts, []);
  assert.deepStrictEqual(B.st.libraries[0].playlist.tracks.map((t) => t.id), [1, 2, 4]);
  B.st.libraries[0].playlist = pl("one", [1, 2, 4, 6]); B.st.libraries[0].snap_at = 4000;
  A.st.libraries[0].playlist = pl("one", [1]); A.st.libraries[0].snap_at = 3500;
  syncRound(B, folder);
  syncRound(A, folder);
  assert.deepStrictEqual(A.st.libraries[0].playlist.tracks.map((t) => t.id), [1, 2, 4, 6]);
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
  folder.set(D.playlistDoc(L3), { url: "https://soundcloud.com/dj/sets/three", snapshot: { at: 9, playlist: pl("three", [7]) } });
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
  // a file system that tells case apart: both names are there, the other one is a copy
  const g = hostFs({ "/c": dirE });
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
    sync.init({ dataDir: data, packaged: false, enqueue: (fn) => fn(), busy: () => false });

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
