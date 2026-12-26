/* Offline checks of the notification list (src/notices.ts, GET / POST /api/notices) and of the tracks that
 * vanished from SoundCloud (core.fetchPlaylist, core.goneForget), the list's first source; the panel's row
 * (web/notices.js), its links and badge, and a gone track's cover on Prepare, in a node vm.
 *
 *   npm run test:notices
 *
 * Fresh states in temp folders; every https request is answered by a stand-in fetch, none leaves the
 * computer; audio is synthetic. */
const assert = require("assert");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
// the server part must never find this computer's rekordbox
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-notices-"));
process.env.DJHQ_RB_DB = path.join(tmp, "no-rekordbox", "master.db");
const core = require("../dist/core");
const notices = require("../dist/notices");
const { checkPlaylist } = require("../dist/doccheck");
const { newUid } = require("../dist/uid");
const config = require("../dist/config");

let failed = 0, passed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  });
}
/** a check of the vanished tracks: they run together on one data folder (goneChecks) */
const gonePending = [];
function gtest(name, fn) {
  test(name, fn);
  gonePending.push(pending.pop());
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

test("U4: an item keeps its track id; one that is no string drops the entry", () => {
  const d = folder("track-id");
  open(d);
  notices.add({ kind: "sc_gone", items: [{ text: "A - B", track: "7" }] });
  notices.add({ kind: "sc_gone", items: [{ text: "A - B", track: 7 }] });
  open(d);
  assert.deepStrictEqual(notices.list().items.map((n) => n.items), [[{ text: "A - B", track: "7" }]]);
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

// ---------------- tracks that vanished from SoundCloud ----------------

const PL = "https://soundcloud.com/velourstatic/sets/warm-up";
/** a made-up api-v2 track; `name` is its title's right side */
const apiTrack = (id, extra = {}) => ({ id, title: `Velour Static - Song ${id}`, permalink_url: `https://soundcloud.com/velourstatic/song-${id}`,
  duration: 30000, user: { username: "Velour Static", permalink: "velourstatic" }, ...extra });

/** the stand-in SoundCloud: what the playlist lists, what the batch read hands out, what one track alone answers */
const SC = { listed: [], handed: new Map(), one: new Map(), failBatch: null, calls: [] };
const answer = (status, body) => ({ ok: status < 300, status, url: "", text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
function standIn(realFetch) {
  return async (u, init) => {
    const url = new URL(String(u));
    if (url.hostname === "127.0.0.1") return realFetch(u, init);
    SC.calls.push(url.pathname + url.search);
    if (url.hostname === "soundcloud.com") {
      const hyd = [{ hydratable: "playlist", data: { id: 55, title: "Warm up", tracks: SC.listed.map((id) => ({ id })) } }];
      return answer(200, `<script>window.__sc_hydration = ${JSON.stringify(hyd)};</script>`);
    }
    // a signed-in write on a Likes page: who, which track, the like
    if (url.pathname === "/me") return answer(200, { id: 7, username: "Velour Static", permalink: "velourstatic" });
    if (url.pathname === "/resolve") {
      const id = Number(/song-(\d+)$/.exec(url.searchParams.get("url"))[1]);
      return answer(200, { kind: "track", ...(SC.handed.get(id) || apiTrack(id)) });
    }
    if (url.pathname.startsWith("/users/7/track_likes")) return answer(200, {});
    if (url.pathname === "/tracks") {
      const ids = url.searchParams.get("ids").split(",").map(Number);
      if (SC.failBatch !== null && ids.includes(SC.failBatch)) return answer(503, "");
      return answer(200, ids.filter((id) => SC.handed.has(id)).map((id) => SC.handed.get(id)));
    }
    const m = /^\/tracks\/(\d+)$/.exec(url.pathname);
    if (m) {
      const a = SC.one.get(Number(m[1])) ?? 404;
      return typeof a === "number" ? answer(a, "") : answer(200, a);
    }
    throw new Error("unexpected request in a test: " + url.href);
  };
}
/** SoundCloud as it is now: these ids listed and handed out */
function soundcloud(ids, extra = {}) {
  SC.listed = [...ids];
  SC.handed = new Map(ids.map((id) => [id, apiTrack(id, extra[id])]));
  SC.one = new Map();
  SC.failBatch = null;
}
/** `id` is deleted on SoundCloud; `listed`: the playlist still names it */
function vanish(id, listed = false) {
  SC.handed.delete(id);
  SC.one.set(id, 404);
  if (!listed) SC.listed = SC.listed.filter((x) => x !== id);
}

const lib = () => core.STATE.libraries[0];
const ids = () => lib().playlist.tracks.map((t) => t.id);
const row = (id) => lib().playlist.tracks.find((t) => t.id === String(id));
const ofKind = (kind) => notices.list().items.filter((n) => n.kind === kind);

/** one library, read once from the stand-in, with nothing noted yet */
async function fresh(list, extra = {}) {
  const S = core.STATE;
  soundcloud(list, extra);
  S.libraries = [{ id: "lib1", uid: newUid(), dir: "", url: PL, playlist: null }];
  S.active = "lib1";
  S.client_id = "made-up-client";
  for (const map of ["assigned", "by_hand", "rejected", "match_ok", "edits", "history"]) S[map] = {};
  await core.refresh();
  notices.op({ op: "clear" });
  SC.calls = [];
}
/** a synthetic WAV in the collection's folder */
function wav(dir, name) {
  const file = path.join(dir, name);
  execFileSync(core.FFMPEG, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=30", file]);
  return file;
}
const tagsOf = (file) => JSON.parse(execFileSync(core.FFPROBE, ["-v", "error", "-show_entries", "format_tags", "-of", "json", file], { encoding: "utf8" })).format.tags || {};

for (const listed of [true, false]) {
  gtest(`a 404 track the playlist ${listed ? "still lists" : "no longer lists"} keeps its row, marked gone, with one notice`, async () => {
    await fresh([1, 2, 3]);
    const was = { ...row(2) };
    vanish(2, listed);
    const view = await core.refresh();
    assert.deepStrictEqual(view.fetch_report, { unreadable: 0, gone: 1 });
    assert.deepStrictEqual(ids(), ["1", "2", "3"]);
    const { gone, ...rest } = row(2);
    assert.ok(gone > 0);
    assert.deepStrictEqual(rest, was);
    assert.strictEqual(view.tracks[1].gone, gone);
    assert.ok(!("gone" in view.tracks[0]));
    assert.deepStrictEqual([notices.list().items.length, notices.summary().unread], [1, 1]);
    const n = ofKind("sc_gone")[0];
    assert.deepStrictEqual([n.tone, n.vars, n.items], ["warn", { n: 1, playlist: "Warm up" }, [{ text: "Velour Static - Song 2", find: "Song 2", lib: lib().uid, track: "2" }]]);
    assert.strictEqual(view.libraries[0].uid, lib().uid);
    // the next refresh: nothing asked about it, nothing new noted, the snapshot's time kept
    const at = lib().snap_at = 1234;
    SC.calls = [];
    const again = await core.refresh();
    assert.deepStrictEqual(again.fetch_report, { unreadable: 0, gone: 0 });
    assert.deepStrictEqual([ids(), row(2).gone, lib().snap_at, notices.list().items.length], [["1", "2", "3"], gone, at, 1]);
    assert.deepStrictEqual(SC.calls.filter((c) => /^\/tracks\/2\b/.test(c)), []);
    assert.strictEqual(SC.calls.filter((c) => c.startsWith("/tracks?")).length, 1, SC.calls.join("\n"));
  });
}

gtest("a track pinned to a file keeps the pin when it vanishes, and its tags can still be written", async () => {
  await fresh([1, 2]);
  const music = folder("gone-music");
  core.STATE.collection = { roots: [{ id: "r1", uid: newUid(), path: music }] };
  const file = wav(music, "some other name.wav");
  core.STATE.assigned = { 2: file };
  core.STATE.by_hand = { 2: true };
  vanish(2);
  const view = await core.refresh();
  assert.strictEqual(core.STATE.assigned["2"], file);
  assert.strictEqual(view.tracks.find((r) => r.id === "2").file, file);
  const v = await core.tagAll();
  assert.deepStrictEqual(v.tag_report.errors, []);
  const tags = tagsOf(file);
  assert.deepStrictEqual([tags.artist, tags.title], ["Velour Static", "Song 2"], JSON.stringify(tags));
});

gtest("alive but no longer listed: the row goes as before, one pl_changed already read, no sc_gone", async () => {
  await fresh([1, 2, 3]);
  SC.listed = [1, 3, 4];
  SC.handed.set(4, apiTrack(4));
  const view = await core.refresh();
  assert.deepStrictEqual([ids(), view.fetch_report.gone], [["1", "3", "4"], 0]);
  assert.deepStrictEqual([ofKind("sc_gone").length, notices.list().items.length, notices.summary().unread], [0, 1, 0]);
  const n = ofKind("pl_changed")[0];
  assert.deepStrictEqual([n.read, n.vars], [true, { playlist: "Warm up", added: 1, removed: 1 }]);
  assert.deepStrictEqual(n.items, [{ text: "Velour Static - Song 4", find: "Song 4", lib: lib().uid, track: "4", mark: "add" },
    { text: "Velour Static - Song 2", find: "Song 2", mark: "remove" }]);
});

gtest("asked and still alive while the playlist lists it: the row stays unmarked", async () => {
  await fresh([1, 2, 3]);
  SC.handed.delete(2);
  SC.one.set(2, apiTrack(2));
  const view = await core.refresh();
  assert.deepStrictEqual([ids(), row(2).gone, view.fetch_report], [["1", "2", "3"], undefined, { unreadable: 1, gone: 0 }]);
  assert.strictEqual(notices.list().items.length, 0);
});

gtest("a 503 for the track, or a failed batch: the row stays unmarked and the next refresh asks again", async () => {
  await fresh([1, 2, 3]);
  vanish(2);
  SC.one.set(2, 503);
  let view = await core.refresh();
  assert.deepStrictEqual([ids(), row(2).gone, view.fetch_report.gone, notices.list().items.length], [["1", "2", "3"], undefined, 0, 0]);
  SC.failBatch = 2;
  SC.calls = [];
  view = await core.refresh();
  assert.deepStrictEqual([ids(), row(2).gone, view.fetch_report.gone], [["1", "2", "3"], undefined, 0]);
  assert.deepStrictEqual(SC.calls.filter((c) => /^\/tracks\/2\b/.test(c)), []);
  SC.failBatch = null;
  SC.one.set(2, 410);
  view = await core.refresh();
  assert.deepStrictEqual([ids(), row(2).gone > 0, view.fetch_report.gone], [["1", "2", "3"], true, 1]);
});

gtest("an answer that is not the track (an error page, an empty or another one) keeps the row and its pin", async () => {
  await fresh([1, 2, 3]);
  const music = folder("unsure-music");
  core.STATE.collection = { roots: [{ id: "r1", uid: newUid(), path: music }] };
  const file = wav(music, "kept by hand.wav");
  core.STATE.assigned = { 2: file };
  core.STATE.by_hand = { 2: true };
  // no longer listed and not in the batch: only the track's own answer may take the row out
  SC.listed = [1, 3];
  SC.handed.delete(2);
  for (const body of ["<html><body>Service unavailable</body></html>", "", "{}", "null", "[]", apiTrack(99)]) {
    SC.one.set(2, body);
    SC.calls = [];
    const view = await core.refresh();
    const what = JSON.stringify(body);
    assert.deepStrictEqual([ids(), row(2).gone, core.STATE.assigned["2"], view.fetch_report.gone], [["1", "2", "3"], undefined, file, 0], what);
    assert.strictEqual(SC.calls.filter((c) => /^\/tracks\/2\?/.test(c)).length, 1, what);
    assert.strictEqual(notices.list().items.length, 0, what);
  }
  SC.one.set(2, apiTrack(2));
  await core.refresh();
  assert.deepStrictEqual(ids(), ["1", "3"]);
});

gtest("more lost tracks than one refresh asks about: the ones left waiting are asked first next time", async () => {
  const all = Array.from({ length: 22 }, (_, i) => i + 1);
  await fresh(all);
  // 2 to 21 are listed, missing from the batch and alive on their own, read after read; 22 is deleted
  for (const id of all.slice(1, 21)) { SC.handed.delete(id); SC.one.set(id, apiTrack(id)); }
  vanish(22, true);
  const asked = () => SC.calls.map((c) => /^\/tracks\/(\d+)\?/.exec(c)).filter(Boolean).map((m) => Number(m[1]));
  let view = await core.refresh();
  assert.deepStrictEqual([asked(), view.fetch_report.gone, row(22).gone], [all.slice(1, 21), 0, undefined]);
  const at = lib().snap_at = 1234;
  SC.calls = [];
  view = await core.refresh();
  assert.deepStrictEqual([asked(), view.fetch_report.gone, row(22).gone > 0], [[22, ...all.slice(1, 20)], 1, true]);
  SC.calls = [];
  await core.refresh();
  assert.deepStrictEqual(asked(), [21, ...all.slice(1, 20)], "the one left out goes first, a gone one is not asked");
  assert.ok(!lib().gone_asked.includes(22) && lib().gone_asked.length === 20, JSON.stringify(lib().gone_asked));
  assert.notStrictEqual(lib().snap_at, at);   // 22 got its mark
  const kept = lib().snap_at = 5678;
  await core.refresh();
  assert.strictEqual(lib().snap_at, kept, "turns alone change no snapshot");
  soundcloud(all);
  await core.refresh();
  assert.ok(!("gone_asked" in lib()), "nothing is waiting any more");
});

// a share link carries its secret as the last path segment or as ?secret_token= (next to Share's tracking)
const SONG2 = "https://soundcloud.com/velourstatic/song-2";
for (const [form, url] of [["in its path", SONG2 + "/s-AbC123"], ["as ?secret_token=", SONG2 + "?secret_token=s-AbC123"],
  ["as ?secret_token= after tracking", SONG2 + "?utm_source=share&secret_token=s-AbC123"]]) {
  gtest(`a private-link track (secret ${form}): not listed it is removed without asking, listed it is asked with the secret`, async () => {
    const secret = { permalink_url: url };
    await fresh([1, 2], { 2: secret });
    vanish(2);
    let view = await core.refresh();
    assert.deepStrictEqual([ids(), view.fetch_report.gone, ofKind("sc_gone").length], [["1"], 0, 0]);
    assert.deepStrictEqual(SC.calls.filter((c) => /^\/tracks\/2\b/.test(c)), []);
    await fresh([1, 2], { 2: secret });
    vanish(2, true);
    view = await core.refresh();
    assert.deepStrictEqual([ids(), view.fetch_report.gone], [["1", "2"], 1]);
    assert.ok(SC.calls.some((c) => /^\/tracks\/2\?client_id=made-up-client&secret_token=s-AbC123$/.test(c)), SC.calls.join("\n"));
  });
}

gtest("U2: a private track with a bare link: taken out it goes without a notice, listed a 404 for its id marks nothing", async () => {
  const token = "s-NeverKeepMe1";
  for (const extra of [{ sharing: "private", secret_token: token }, { sharing: "private" }, { secret_token: token }]) {
    const what = JSON.stringify(extra);
    await fresh([1, 2], { 2: extra });
    assert.strictEqual(row(2).priv, true, what);
    assert.ok(!("priv" in row(1)), what);
    assert.ok(!JSON.stringify(core.STATE.libraries).includes(token), "the secret is never kept");
    vanish(2);
    let view = await core.refresh();
    assert.deepStrictEqual([ids(), view.fetch_report.gone, ofKind("sc_gone").length], [["1"], 0, 0], what);
    assert.deepStrictEqual(SC.calls.filter((c) => /^\/tracks\/2\b/.test(c)), [], what);
    await fresh([1, 2], { 2: extra });
    vanish(2, true);
    view = await core.refresh();
    assert.deepStrictEqual([ids(), row(2).gone, row(2).priv, view.fetch_report, ofKind("sc_gone").length], [["1", "2"], undefined, true, { unreadable: 1, gone: 0 }, 0], what);
  }
  // a public track says so and behaves as before
  await fresh([1, 2], { 2: { sharing: "public", secret_token: null } });
  assert.ok(!("priv" in row(2)));
  vanish(2);
  const view = await core.refresh();
  assert.deepStrictEqual([ids(), row(2).gone > 0, view.fetch_report.gone], [["1", "2"], true, 1]);
});

gtest("U3: a gone track offers its other free link, not SoundCloud's dead download, and its N/A mark stays", async () => {
  const gate = "https://hypeddit.com/velour/song2";
  await fresh([1, 2], { 2: { downloadable: true, has_downloads_left: true, purchase_url: gate, purchase_title: "Free Download" } });
  core.STATE.na = {};
  const free = (view) => view.tracks.find((r) => r.id === "2").links.filter((l) => l.kind === "free").map((l) => l.url);
  assert.deepStrictEqual(free(await core.buildView()), [SONG2]);
  await core.setOverride({ id: 2, status: "na" });
  const mark = { ...core.STATE.na["2"] };
  vanish(2);
  const view = await core.refresh();
  assert.ok(row(2).gone > 0);
  assert.deepStrictEqual(free(view), [gate]);
  assert.deepStrictEqual([view.reavailable, view.tracks.find((r) => r.id === "2").na, core.STATE.na["2"]], [[], true, mark]);
  // only a file that turns up ends it
  const music = folder("na-music");
  core.STATE.collection = { roots: [{ id: "r1", uid: newUid(), path: music }] };
  wav(music, "Velour Static - Song 2.wav");
  const found = await core.buildView();
  assert.deepStrictEqual([found.tracks.find((r) => r.id === "2").have, found.tracks.find((r) => r.id === "2").na, core.STATE.na["2"]], [true, false, undefined]);
});

gtest("U4: after the title is edited in Check names, clicking the notice still finds the row", async () => {
  await fresh([1, 2, 3]);
  // no file for the row: its name in the file would answer the old search too
  core.STATE.collection = { roots: [{ id: "r1", uid: newUid(), path: folder("renamed-music") }] };
  vanish(2);
  await core.refresh();
  const view = await core.setEdit({ id: 2, artist: "Velour Static", title: "Another Name" });
  const run = drawnPage();
  run(fs.readFileSync(path.join(__dirname, "..", "web", "pages", "playlist.js"), "utf8"));
  /** the list as it survives a restart, then a click on its first item */
  const click = async (change) => {
    open(folder("gone-data"));
    const n = JSON.parse(JSON.stringify(ofKind("sc_gone")[0]));
    change(n.items[0]);
    await run(`go = () => {}; render = () => {}; Q = '';
      DATA = ${JSON.stringify({ active: view.active, libraries: view.libraries, tracks: view.tracks })};
      NT_LIST = [${JSON.stringify(n)}]; ntGo(${n.id}, 0)`);
    return JSON.parse(run("JSON.stringify([Q, DATA.tracks.filter(r => matchesQ(r, Q.trim().toLowerCase())).map(r => r.id)])"));
  };
  assert.deepStrictEqual(await click(() => {}), ["Another Name", ["2"]]);
  // an entry from before the id was kept, and one whose track is no longer listed: what was stored
  assert.deepStrictEqual(await click((item) => { delete item.track; }), ["Song 2", []]);
  assert.deepStrictEqual(await click((item) => { item.track = "99"; }), ["Song 2", []]);
});

gtest("a track that comes back gets a fresh row without the mark", async () => {
  await fresh([1, 2, 3]);
  const added = row(2).added;
  vanish(2);
  await core.refresh();
  assert.ok(row(2).gone);
  soundcloud([1, 2, 3], { 2: { title: "Velour Static - Song 2 (back)" } });
  await core.refresh();
  assert.deepStrictEqual([ids(), "gone" in row(2), row(2).title, row(2).added], [["1", "2", "3"], false, "Velour Static - Song 2 (back)", added]);
});

gtest("21 lost tracks: 20 are asked about, the 21st is kept unmarked", async () => {
  const all = Array.from({ length: 22 }, (_, i) => i + 1);
  await fresh(all);
  for (const id of all.slice(1)) vanish(id);
  const view = await core.refresh();
  assert.strictEqual(SC.calls.filter((c) => /^\/tracks\/\d+\?/.test(c)).length, 20);
  assert.deepStrictEqual([ids(), view.fetch_report.gone, row(21).gone > 0, row(22).gone], [all.map(String), 20, true, undefined]);
  assert.strictEqual(ofKind("sc_gone")[0].items.length, 20);
});

gtest("Forget then Undo: the row back at its place with its pin; Forget twice is unchanged; a live row is refused", async () => {
  await fresh([1, 2, 3]);
  const music = folder("forget-music");
  core.STATE.collection = { roots: [{ id: "r1", uid: newUid(), path: music }] };
  const file = wav(music, "pinned by hand.wav");
  core.STATE.assigned = { 2: file };
  core.STATE.by_hand = { 2: true };
  vanish(2);
  await core.refresh();
  const kept = { ...row(2) };
  await assert.rejects(core.goneForget({ id: 1 }), (e) => e.code === "bad_request");
  const view = await core.goneForget({ id: 2, lib: "lib1" });
  assert.deepStrictEqual([ids(), core.STATE.assigned["2"], !!view.undo_ref, view.unchanged], [["1", "3"], undefined, true, undefined]);
  assert.ok(fs.existsSync(file), "the file stays");
  const lines = core.STATE.history["t:2"].length;
  const again = await core.goneForget({ id: 2 });
  assert.deepStrictEqual([again.unchanged, again.undo_ref, core.STATE.history["t:2"].length], [true, undefined, lines]);
  const undone = await core.historyUndo({ refs: [view.undo_ref] });
  assert.deepStrictEqual(undone.undo_report.errors, []);
  assert.deepStrictEqual([ids(), row(2), core.STATE.assigned["2"], core.STATE.by_hand["2"]], [["1", "2", "3"], kept, file, true]);
});

gtest("a new link of the same playlist keeps the gone rows and counts without them; another playlist drops them", async () => {
  await fresh([1, 2, 3]);
  vanish(2);
  await core.refresh();
  let view = await core.libraryOp({ op: "set_url", url: PL });
  assert.deepStrictEqual(view.fetch_report, { unreadable: 0, same: 2, of: 2, had: 2 });
  assert.deepStrictEqual([ids(), row(2).gone > 0], [["1", "2", "3"], true]);
  soundcloud([7, 8]);
  view = await core.libraryOp({ op: "set_url", url: PL, confirm: true });
  assert.deepStrictEqual([ids(), view.fetch_report.had], [["7", "8"], 2]);
});

gtest("a download moved in on its own is noted", async () => {
  await fresh([1]);
  const music = folder("auto-music"), inbox = folder("auto-downloads");
  core.STATE.collection = { roots: [{ id: "r1", uid: newUid(), path: music }] };
  const was = core.STATE.inbox_dir;
  core.STATE.inbox_dir = inbox;
  core.STATE.settings = { auto_move: true };
  try {
    wav(inbox, "Velour Static - Song 1.wav");
    const r = await core.inboxView();
    assert.deepStrictEqual(r.moved, ["Velour Static - Song 1.wav"], JSON.stringify(r));
    const n = ofKind("moved_in")[0];
    assert.deepStrictEqual([n.tone, n.vars, n.items, n.read], ["ok", { n: 1 }, [{ text: "Velour Static - Song 1.wav" }], undefined]);
  } finally { core.STATE.inbox_dir = was; core.STATE.settings = {}; }
});

gtest("a configuration document keeps a gone mark and refuses one that is no time", async () => {
  const pl = (gone) => ({ title: "Warm up", url: PL, tracks: [{ id: 1, title: "T", user: "U", dur: 30, url: "", art: "", gone }] });
  assert.strictEqual(checkPlaylist(pl(1700000000000), "p").tracks[0].gone, 1700000000000);
  assert.ok(!("gone" in checkPlaylist(pl(undefined), "p").tracks[0]));
  for (const bad of ["x", null, true]) assert.throws(() => checkPlaylist(pl(bad), "p"), (e) => e.code === "config_invalid", String(bad));
});

gtest("U2: a configuration document keeps the private mark and refuses one that is no yes or no", async () => {
  const pl = (priv) => ({ title: "Warm up", url: PL, tracks: [{ id: 1, title: "T", user: "U", dur: 30, url: "", art: "", priv }] });
  assert.strictEqual(checkPlaylist(pl(true), "p").tracks[0].priv, true);
  assert.ok(!("priv" in checkPlaylist(pl(undefined), "p").tracks[0]));
  for (const bad of ["s-AbC123", null, 1]) assert.throws(() => checkPlaylist(pl(bad), "p"), (e) => e.code === "config_invalid", String(bad));
});

// ---- a re-upload: the gone row and a live row of the same recording ----

const rowOf = (view, id) => view.tracks.find((r) => r.id === String(id));
/** `[have, file]` of the gone row 2 and of the new upload 9 */
const pair = (view) => [2, 9].map((id) => [rowOf(view, id).have, rowOf(view, id).file]);
/** Track 2 is deleted and the artist's new upload, 9, is in the playlist; one file in the collection.
 *  `old` / `again`: what SoundCloud says of 2 and of 9; `before(file)`: the choices made before the refresh. */
async function reupload(dirName, { file = "Velour Static - Song 2.wav", old = {}, again = {}, before } = {}) {
  await fresh([1, 2], { 2: old });
  const music = folder(dirName);
  core.STATE.collection = { roots: [{ id: "r1", uid: newUid(), path: music }] };
  const f = wav(music, file);
  if (before) await before(f);
  soundcloud([1, 2, 9], { 9: { title: "Velour Static - Song 2", ...again } });
  vanish(2);
  const view = await core.refresh();
  assert.ok(row(2).gone > 0 && !row(9).gone);
  return { f, view };
}
const byHand = (f) => { core.STATE.assigned = { 2: f }; core.STATE.by_hand = { 2: true }; };

gtest("U1: a re-uploaded track gets the file the gone row had matched by itself, and gives it back when it leaves", async () => {
  const { f, view } = await reupload("again-auto");
  assert.deepStrictEqual(pair(view), [[false, null], [true, f]]);
  assert.strictEqual(view.tracks.filter((r) => r.file === f).length, 1, "the playlist's matched files hold it once");
  assert.ok(rowOf(view, 2).gone > 0, "the old row keeps its label");
  // the new upload is taken out of the playlist: the old row has the file again
  soundcloud([1]);
  SC.one.set(9, apiTrack(9));
  const after = await core.refresh();
  assert.deepStrictEqual([ids(), rowOf(after, 2).have, rowOf(after, 2).file], [["1", "2"], true, f]);
});

gtest("U1: the re-upload uses a pin made by hand, and Forget or its Undo on the old row leaves it the file", async () => {
  const { f, view } = await reupload("again-pin", { file: "some other name.wav", before: byHand });
  assert.deepStrictEqual(pair(view), [[false, null], [true, f]]);
  assert.deepStrictEqual([rowOf(view, 9).manual_match, rowOf(view, 2).pinned], [true, false]);
  assert.deepStrictEqual([core.STATE.assigned, core.STATE.by_hand], [{ 2: f }, { 2: true }], "pinned to one track");
  const forgot = await core.goneForget({ id: 2 });
  assert.deepStrictEqual([ids(), rowOf(forgot, 9).file, rowOf(forgot, 9).manual_match, core.STATE.assigned], [["1", "9"], f, true, { 2: f }]);
  const undone = await core.historyUndo({ refs: [forgot.undo_ref] });
  assert.deepStrictEqual([undone.undo_report.errors, ids(), rowOf(undone, 9).file, rowOf(undone, 2).file], [[], ["1", "2", "9"], f, null]);
  assert.deepStrictEqual([core.STATE.assigned, core.STATE.by_hand, rowOf(undone, 9).manual_match], [{ 2: f }, { 2: true }, true]);
  assert.ok(fs.existsSync(f));
});

gtest("U1: another length, or another uploader and name, leaves the file with the gone row", async () => {
  const other = { user: { username: "Other Act" } };
  const cases = [
    ["length", { again: { duration: 60000 } }],
    ["name", { again: { title: "Other Act - Elsewhere", ...other } }],
    ["bare-title", { old: { title: "Song 2" }, again: { title: "Song 2", ...other } }],
    ["not-latin", { old: { title: "Первая" }, again: { title: "Вторая" } }],
  ];
  for (const [name, opts] of cases) {
    const { f, view } = await reupload("keeps-" + name, { file: "some other name.wav", before: byHand, ...opts });
    assert.deepStrictEqual([rowOf(view, 2).have, rowOf(view, 2).file, rowOf(view, 9).file, core.STATE.assigned], [true, f, null, { 2: f }], name);
  }
});

gtest("U1: a re-upload that said no to the file, or to any file, does not get the pin", async () => {
  for (const [name, said, pins] of [
    ["rejected", (f) => { core.STATE.rejected = { 9: [f] }; }, (f) => ({ 2: f })],
    ["no-file", () => { core.STATE.assigned[9] = ""; }, (f) => ({ 2: f, 9: "" })],
  ]) {
    const { f, view } = await reupload("said-" + name, { before: (file) => { byHand(file); said(file); } });
    assert.deepStrictEqual(pair(view), [[false, null], [false, null]], name);
    assert.deepStrictEqual(core.STATE.assigned, pins(f), name);
  }
});

gtest("U1: a new download goes to the re-upload, also one the old track's Free DL brought", async () => {
  const was = core.STATE.inbox_dir;
  const inbox = folder("again-downloads");
  try {
    for (const dl of [false, true]) {
      core.STATE.inbox_dir = was;
      await reupload("again-inbox-" + dl, { file: "unrelated.wav" });
      core.STATE.inbox_dir = inbox;
      const file = wav(inbox, "Velour Static - Song 2.wav");
      core.STATE.dl_origin = dl ? { [file]: { track: "2", at: Date.now() } } : {};
      const view = await core.buildView();
      assert.deepStrictEqual([rowOf(view, 2).in_inbox, rowOf(view, 9).in_inbox?.name], [null, "Velour Static - Song 2.wav"], String(dl));
      const r = await core.inboxView({ auto: false });
      assert.deepStrictEqual(r.items.map((i) => i.id), ["9"], String(dl));
    }
  } finally { core.STATE.inbox_dir = was; core.STATE.dl_origin = {}; }
});

gtest("U1: the re-upload is matched by the old row's corrected name too, also after Forget on that row", async () => {
  const raw = { title: "Unreleased ID 04", user: { username: "North Label" } };
  const { f, view } = await reupload("again-edited", { file: "Caroline Lake - Vertical Sky.wav", old: raw, again: raw,
    before: () => core.setEdit({ id: 2, artist: "Caroline Lake", title: "Vertical Sky" }) });
  assert.deepStrictEqual(pair(view), [[false, null], [true, f]]);
  const forgot = await core.goneForget({ id: 2 });
  assert.strictEqual(rowOf(forgot, 9).file, f);
  const undone = await core.historyUndo({ refs: [forgot.undo_ref] });
  assert.deepStrictEqual([undone.undo_report.errors, pair(undone), core.STATE.assigned], [[], [[false, null], [true, f]], {}]);
});

gtest("U1: what the old row said no to, the re-upload does not get either", async () => {
  const { view } = await reupload("again-not-this", { before: (f) => { core.STATE.rejected = { 2: [f] }; } });
  assert.deepStrictEqual(pair(view), [[false, null], [false, null]]);
});

gtest("U1: a download from the old row's Free DL goes to the re-upload, whatever its name", async () => {
  const was = core.STATE.inbox_dir;
  try {
    const gate = "https://hypeddit.com/velour/song2";
    const { f } = await reupload("again-master", { file: "unrelated.wav", old: { purchase_url: gate, purchase_title: "Free Download" } });
    const inbox = core.STATE.inbox_dir = folder("master-downloads");
    const file = wav(inbox, "master.wav");
    core.noteDownload(core.knownLink("2", gate), { file });
    assert.strictEqual(core.STATE.dl_origin[file].track, "2");
    const r = await core.inboxView({ auto: false });
    assert.deepStrictEqual([r.items.map((i) => [i.id, i.from_dl]), r.unmatched], [[["9", true]], []]);
    const moved = await core.inboxMove({ file: "master.wav", id: 9 });
    assert.strictEqual(rowOf(moved, 9).file, path.join(path.dirname(f), "master.wav"));
  } finally { core.STATE.inbox_dir = was; core.STATE.dl_origin = {}; }
});

gtest("U1: another playlist that has only the old track keeps its pinned file", async () => {
  for (const readOther of [false, true]) {
    const name = "other-list-" + readOther;
    let other;
    const { f, view } = await reupload(name, { file: "final master 045.wav", before: async (file) => {
      await core.setAssign({ id: 2, file });
      other = { ...JSON.parse(JSON.stringify(lib())), id: "lib2", uid: newUid(), url: "https://soundcloud.com/velourstatic/sets/second" };
      core.STATE.libraries.push(other);
      if (readOther) { soundcloud([1]); vanish(2); await core.fetchPlaylist(other); }
    } });
    const there = async () => rowOf(await core.buildView(other), 2).file;
    assert.deepStrictEqual([rowOf(view, 9).file, await there(), core.STATE.assigned], [f, f, { 2: f }], name);
    // Forget on this playlist's old row: the other playlist still needs the pin
    await core.goneForget({ id: 2 });
    assert.deepStrictEqual([await there(), core.STATE.assigned], [f, { 2: f }], name);
  }
});

gtest("U1: Undo of a pin on the old track takes the file off the re-upload too", async () => {
  // pinned before the refresh that found the re-upload
  let pin;
  const { view } = await reupload("undo-before", { file: "some other name.wav", before: async (file) => { pin = await core.setAssign({ id: 2, file }); } });
  assert.strictEqual(rowOf(view, 9).have, true);
  let undone = await core.historyUndo({ refs: [pin.undo_ref] });
  assert.deepStrictEqual([undone.undo_report.errors, pair(undone), core.STATE.assigned, core.STATE.by_hand], [[], [[false, null], [false, null]], {}, {}]);
  // picked on the old row afterwards
  const { f } = await reupload("undo-after", { file: "some other name.wav" });
  pin = await core.setAssign({ id: 2, file: f });
  assert.strictEqual(rowOf(pin, 9).file, f);
  undone = await core.historyUndo({ refs: [pin.undo_ref] });
  assert.deepStrictEqual([undone.undo_report.errors, rowOf(undone, 9).file, core.STATE.assigned], [[], null, {}]);
});

gtest("U1: on the re-upload, the old row's pin behaves as its own: same file is no change, back to automatic has an Undo", async () => {
  const { f } = await reupload("own-pin", { file: "some other name.wav", before: byHand });
  const same = await core.setAssign({ id: 9, file: f });
  assert.deepStrictEqual([same.unchanged, same.undo_ref, core.STATE.assigned], [true, undefined, { 2: f }]);
  const auto = await core.setAssign({ id: 9, file: null });
  assert.deepStrictEqual([pair(auto), core.STATE.assigned, !!auto.undo_ref], [[[false, null], [false, null]], { 2: f }, true]);
  const again = await core.setAssign({ id: 9, file: null });
  assert.deepStrictEqual([again.unchanged, again.undo_ref], [true, undefined], "automatic already");
  let undone = await core.historyUndo({ refs: [auto.undo_ref] });
  assert.deepStrictEqual([pair(undone), core.STATE.assigned], [[[false, null], [true, f]], { 2: f }]);
  const no = await core.setAssign({ id: 9, reject: f });
  assert.deepStrictEqual([rowOf(no, 9).file, core.STATE.assigned], [null, { 2: f }]);
  assert.strictEqual((await core.setAssign({ id: 9, file: null })).unchanged, true, "it said no to the old pin: nothing to leave");
  undone = await core.historyUndo({ refs: [no.undo_ref] });
  assert.strictEqual(rowOf(undone, 9).file, f);
});

gtest("U1: a download that replaces the file the re-upload used leaves the pin to its Undo", async () => {
  const was = core.STATE.inbox_dir;
  try {
    const { f } = await reupload("replace-pin", { file: "some other name.wav", before: byHand });
    const inbox = core.STATE.inbox_dir = folder("replace-downloads");
    wav(inbox, "Velour Static - Song 2.wav");
    const was = fs.statSync(f);
    const moved = await core.inboxMove({ file: "Velour Static - Song 2.wav", id: 9, replace: f, replace_stamp: was.size + ":" + was.mtimeMs });
    assert.ok(!fs.existsSync(f) && rowOf(moved, 9).file !== f);
    const undone = await core.historyUndo({ refs: moved.move_report.undo });
    assert.deepStrictEqual([undone.undo_report.done, undone.undo_report.errors, rowOf(undone, 9).file, core.STATE.assigned, core.STATE.by_hand], [1, [], f, { 2: f }, { 2: true }]);
  } finally { core.STATE.inbox_dir = was; }
});

gtest("U1: Forget on the old row keeps what the re-upload took over: the pin, Not this file and the Free DL", async () => {
  // a second playlist still lists the old track: this one keeps the pinned file all the same
  let other;
  const pinned = await reupload("link-pin", { file: "final master 045.wav", before: async (file) => {
    byHand(file);
    other = { ...JSON.parse(JSON.stringify(lib())), id: "lib2", uid: newUid(), url: "https://soundcloud.com/velourstatic/sets/second" };
    core.STATE.libraries.push(other);
  } });
  const forgot = await core.goneForget({ id: 2 });
  assert.deepStrictEqual([rowOf(forgot, 9).have, rowOf(forgot, 9).file], [true, pinned.f], "pin");
  assert.strictEqual(rowOf(await core.buildView(other), 2).file, pinned.f, "pin, the other playlist");
  // "Not this file" said on the old row
  await reupload("link-rejected", { before: (f) => { core.STATE.rejected = { 2: [f] }; } });
  assert.strictEqual(rowOf(await core.goneForget({ id: 2 }), 9).file, null, "rejected");
  assert.strictEqual(rowOf(await core.buildView(), 9).file, null, "rejected, the next view");
  // a download of the old row's Free DL, under a name that says nothing
  const was = core.STATE.inbox_dir;
  try {
    const gate = "https://hypeddit.com/velour/song2";
    await reupload("link-dl", { file: "unrelated.wav", old: { purchase_url: gate, purchase_title: "Free Download" } });
    const inbox = core.STATE.inbox_dir = folder("link-downloads");
    core.noteDownload(core.knownLink("2", gate), { file: wav(inbox, "master.wav") });
    await core.goneForget({ id: 2 });
    const r = await core.inboxView({ auto: false });
    assert.deepStrictEqual(r.items.map((i) => [i.id, i.from_dl]), [["9", true]], "Free DL");
  } finally { core.STATE.inbox_dir = was; core.STATE.dl_origin = {}; }
});

gtest("U1: a later change of the new upload's title does not take it apart from the old one", async () => {
  for (const [name, forget, opts] of [
    ["auto", false, {}],
    ["auto-forgotten", true, {}],
    ["pin", false, { file: "some other name.wav", before: byHand }],
  ]) {
    const { f } = await reupload("retitled-" + name, opts);
    if (forget) await core.goneForget({ id: 2 });
    soundcloud(forget ? [1, 9] : [1, 2, 9], { 9: { title: "Velour Static - Quite Another Thing" } });
    if (!forget) vanish(2);
    const view = await core.refresh();
    assert.deepStrictEqual([row(9).title, rowOf(view, 9).file], ["Velour Static - Quite Another Thing", f], name);
    // a second new upload under the new name takes it all over
    soundcloud([1, 9, 12], { 12: { title: "Velour Static - Quite Another Thing" } });
    vanish(9);
    assert.strictEqual(rowOf(await core.refresh(), 12).file, f, name + ", uploaded a third time");
  }
});

gtest("U1: the link to the old upload is kept in a configuration document, and a broken one is refused", async () => {
  await reupload("link-document");
  const was = row(9).was;
  assert.deepStrictEqual(was.map((w) => w.id), ["2"]);
  const at = lib().snap_at = 1000;
  await core.refresh();
  assert.deepStrictEqual([lib().snap_at, row(9).was], [at, was], "a read that changes nothing keeps the snapshot's time");
  // (as the document carries it: SoundCloud ids are numbers there; the state's text ids are written with trackOut)
  const doc = JSON.parse(JSON.stringify(lib().playlist));
  doc.tracks = doc.tracks.map(require("../dist/trackid").trackOut);
  assert.deepStrictEqual(checkPlaylist(doc, "p").tracks.find((t) => t.id === "9").was, was);
  const pl = (x) => ({ title: "Warm up", url: PL, tracks: [{ id: 9, title: "T", user: "U", dur: 30, url: "", art: "", was: x }] });
  for (const bad of ["2", [null], [{ id: "2", at: 1, names: [] }], [{ id: 2, at: 1, names: [3] }], [{ id: 2, at: 1, names: [], free: "yes" }]])
    assert.throws(() => checkPlaylist(pl(bad), "p"), (e) => e.code === "config_invalid", JSON.stringify(bad));
});

gtest("U1: a configuration file carries the pin of a forgotten old track with the new upload's row", async () => {
  await reupload("link-export", { file: "some other name.wav", before: byHand });
  await core.goneForget({ id: 2 });
  const out = config.buildExport({}).libraries[0];
  assert.deepStrictEqual([out.playlist.tracks.map((t) => t.id), out.tracks["2"]], [[1, 9], { file: "@0/some other name.wav", by_hand: true }]);
});

gtest("U1: back to automatic on the re-upload clears the choice in one step, and Undo brings it back", async () => {
  let other;
  const { f } = await reupload("one-step", { file: "some other name.wav", before: async (file) => {
    byHand(file);
    other = { ...JSON.parse(JSON.stringify(lib())), id: "lib2", uid: newUid(), url: "https://soundcloud.com/velourstatic/sets/second" };
    core.STATE.libraries.push(other);
  } });
  const second = wav(path.dirname(f), "picked later.wav");
  const pick = await core.setAssign({ id: 9, file: second });
  assert.strictEqual(rowOf(pick, 9).file, second);
  const auto = await core.setAssign({ id: 9, file: null });
  assert.deepStrictEqual([rowOf(auto, 9).file, rowOf(auto, 9).manual_match], [null, false], "not the old pin again");
  assert.strictEqual(rowOf(await core.buildView(other), 2).file, f, "the other playlist keeps the old track's pin");
  // a refresh does not bring the old pin back
  assert.strictEqual(rowOf(await core.refresh(), 9).file, null);
  const undone = await core.historyUndo({ refs: [auto.undo_ref] });
  assert.deepStrictEqual([undone.undo_report.errors, rowOf(undone, 9).file, rowOf(undone, 9).manual_match], [[], second, true]);
});

gtest("U1: removing the new upload and its Undo bring back what it had taken over from a forgotten track", async () => {
  const { f } = await reupload("removed-again", { file: "some other name.wav", before: byHand });
  await core.goneForget({ id: 2 });
  lib().url = "https://soundcloud.com/velourstatic/likes";
  const url = "https://soundcloud.com/velourstatic/song-9";
  const out = await core.scSetInPlaylist("made-up-token", url, false);
  assert.deepStrictEqual([ids(), core.STATE.assigned], [["1"], {}]);
  const back = await core.scSetInPlaylist("made-up-token", url, true, false, { undo: out.sc_result.undo });
  assert.deepStrictEqual([rowOf(back, 9).file, core.STATE.assigned, core.STATE.by_hand], [f, { 2: f }, { 2: true }]);
});

async function goneChecks() {
  const realFetch = global.fetch;
  global.fetch = standIn(realFetch);
  core.init(folder("gone-data"), false);
  /** every view lists the downloads folder: an empty one of the test's own, never this computer's */
  core.STATE.inbox_dir = folder("gone-downloads");
  try { for (const run of gonePending) await run(); }
  finally { core.shutdown(); global.fetch = realFetch; }
}

// ---------------- the panel's row (web/notices.js) ----------------

/** the page's strings, app.js and notices.js in a vm with a DOM that does nothing */
function noticesPage(extra = []) {
  const vm = require("vm");
  const WEB = path.join(__dirname, "..", "web");
  const el = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getAttribute: () => null,
    removeAttribute() {}, hasAttribute: () => false, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    appendChild: (c) => c, remove() {}, contains: () => false, closest: () => null, focus() {}, innerHTML: "", textContent: "" });
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const ctx = {
    document: { documentElement: el(), body: el(), hidden: false, activeElement: null, addEventListener() {}, removeEventListener() {},
      querySelector: () => null, querySelectorAll: () => [], createElement: () => el(), getElementById: () => null },
    localStorage: storage, sessionStorage: storage, console, URL, setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: { language: "en", languages: ["en"], platform: "MacIntel", userAgent: "node" },
    location: { search: "", href: "http://127.0.0.1/", hostname: "127.0.0.1", reload() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }), requestAnimationFrame: (f) => setTimeout(f, 0),
    addEventListener() {}, removeEventListener() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const index = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
  const langs = [...index.matchAll(/<script src="(lang\/[^"]+)"><\/script>/g)].map((m) => m[1]);
  for (const f of ["i18n.js", ...langs, "app.js", "notices.js", "listkit.js", ...extra]) vm.runInContext(fs.readFileSync(path.join(WEB, f), "utf8"), ctx, { filename: "web/" + f });
  vm.runInContext("I18N.init('en')", ctx);
  return (code) => vm.runInContext(code, ctx);
}

test("a row shows a title, a second line and items with markup as text", () => {
  const run = noticesPage();
  const bad = "<img src=x onerror=alert(1)>";
  const entry = { id: 7, at: Date.now(), kind: "task", tone: "fail", vars: { label: bad, result: bad },
    items: [{ text: bad, note: bad, mark: "fail" }, { text: bad, lib: "a", find: bad }] };
  const html = run(`NT_OPEN.add(7); ntRowHtml(${JSON.stringify(entry)})`);
  assert.ok(!html.includes("<img"), html);
  assert.ok(html.includes('<div class="q-label">&lt;img src=x onerror=alert(1)&gt;</div>'), html);
  assert.ok(html.includes('aria-expanded="true"') && html.includes("2 items") && html.includes('onclick="ntGo(7, 1)"'), html);
  const kept = run(`ntRowHtml(${JSON.stringify({ id: 8, at: Date.now(), kind: "sc_gone", tone: "warn", vars: { n: 2, playlist: bad } })})`);
  assert.ok(!kept.includes("<img"), kept);
  assert.ok(kept.includes("2 tracks are no longer on SoundCloud") && kept.includes("&lt;img"), kept);
});

test("a row's words: the kind's strings with their plural in both languages, else what the entry says", () => {
  const run = noticesPage();
  const words = (n) => JSON.parse(run(`JSON.stringify(ntWords(${JSON.stringify(n)}))`));
  const gone = { kind: "sc_gone", vars: { n: 1, playlist: "Warm up" } };
  assert.deepStrictEqual(words(gone), { title: "1 track is no longer on SoundCloud", text: "Warm up. DJ HQ kept its details, so you can still write its tags." });
  assert.deepStrictEqual(words({ kind: "task", vars: { label: "Convert", result: "2 files" } }), { title: "Convert", text: "2 files" });
  assert.deepStrictEqual(words({ kind: "not_known" }), { title: "", text: "" });
  run("I18N.init('pl')");
  assert.strictEqual(words({ kind: "moved_in", vars: { n: 5 } }).title, "5 pobranych plików przeniesionych do kolekcji");
  assert.strictEqual(words({ kind: "pl_changed", vars: { playlist: "Warm up", added: 2, removed: 0 } }).text, "Warm up: dodano 2, usunięto 0");
});

/** a page whose elements keep what is written into them, for render() and the badge */
function drawnPage() {
  const run = noticesPage();
  run(`const SEEN = new Map();
    const make = (key) => ({ hidden: false, innerHTML: '', textContent: '', className: '', title: '', parentElement: {}, setAttribute() {}, getAttribute: () => null,
      querySelector: (s) => find(key + ' ' + s), classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
    const find = (s) => { if (!SEEN.has(s)) SEEN.set(s, make(s)); return SEEN.get(s); };
    document.querySelector = (s) => s === '.overlay' ? null : find(s);
    renderSidebar = () => {}; safetyNotesHtml = () => ''; paintStatus = () => {}; bandcampRun = () => {}; buyLookupRun = () => {}; toast = () => {};
    PAGES.missing = { title: () => 'Missing', body: () => '' }; PAGES.welcome = { noData: () => '' };`);
  return run;
}
const BADGE = `[find('#btn-notices .q-badge').textContent, find('#btn-notices .q-badge').className].join('|')`;

test("the bell counts the unread entries of a playlist that was never read", () => {
  const run = drawnPage();
  run(`DATA = { active: 'lib1', libraries: [{ id: 'lib1' }], ready: false, notices: { rev: 5, unread: 2 } }; render();`);
  assert.strictEqual(run(BADGE), "2|q-badge on");
});

test("the bell counts what a refresh brought while the user is busy and the page is not redrawn", async () => {
  const run = drawnPage();
  await run(`DATA = { active: 'lib1', libraries: [{ id: 'lib1' }], ready: true, tracks: [] }; EDIT_ID = 1;
    api = async () => ({ ...DATA, notices: { rev: 6, unread: 1 } });
    refreshRun('lib1', { manual: false })`);
  assert.strictEqual(run(BADGE), "1|q-badge on");
});

test("a notice opens the playlist it is about, never another that has its old id", async () => {
  const run = drawnPage();
  const click = async (libs) => {
    await run(`var SAID = [], ASKED = [], WENT = [];
      toast = (m) => SAID.push(String(m)); go = (p) => WENT.push(p); render = () => {}; Q = '';
      api = async (p, body) => { ASKED.push(body.id); return { ...DATA, active: body.id }; };
      DATA = { active: 'lib2', libraries: ${JSON.stringify(libs)} };
      NT_LIST = [{ id: 1, kind: 'sc_gone', items: [{ text: 'A - Song 2', find: 'Song 2', lib: 'uid-old' }] }];
      ntGo(1, 0)`);
    return JSON.parse(run("JSON.stringify({ said: SAID, asked: ASKED, went: WENT, q: Q })"));
  };
  // removed, and the playlist added next got its id: the one on screen or not
  assert.deepStrictEqual(await click([{ id: "lib2", uid: "uid-new" }]), { said: ["This playlist is no longer in DJ HQ"], asked: [], went: [], q: "" });
  assert.deepStrictEqual(await click([{ id: "lib1", uid: "uid-new" }, { id: "lib2", uid: "uid-other" }]).then((r) => [r.said.length, r.asked, r.went]), [1, [], []]);
  // still here, under any id
  assert.deepStrictEqual(await click([{ id: "lib2", uid: "uid-old" }]), { said: [], asked: [], went: ["all"], q: "Song 2" });
  assert.deepStrictEqual(await click([{ id: "lib2", uid: "uid-new" }, { id: "lib7", uid: "uid-old" }]), { said: [], asked: ["lib7"], went: ["all"], q: "Song 2" });
});

test("the cover of a gone track opens nothing on Prepare either", () => {
  const run = noticesPage(["player.js", "pages/playlist.js", "pages/prepare.js"]);
  const html = (gone) => run(`DATA = { devices: [], local_files: [], tracks: [{ id: 2, file: '/m/a.wav', path: '/m/a.wav', title: 'Song 2', artist: 'A', tagged: false,
      art: 'https://i1.sndcdn.com/a.jpg', url: 'https://soundcloud.com/velourstatic/song-2'${gone ? ", gone: 1234" : ""} }] };
    fileIssueTags = () => []; playBtn = () => ''; ppRow(ppAttention()[0])`);
  assert.ok(html(false).includes('onclick="scOpenArt(this)"'), html(false));
  const gone = html(true);
  assert.ok(gone.includes('<span class="art">') && !gone.includes("scOpenArt") && !gone.includes("soundcloud.com"), gone);
});

test("a row's mark says how it went and removes nothing: the X at the end of the row does", () => {
  const run = noticesPage();
  const row = run(`ntRowHtml({ id: 7, at: 1, kind: 'task', tone: 'fail', vars: { label: 'Convert' } })`);
  assert.ok(/<span class="q-ic">/.test(row) && !/class="q-ic[^"]*q-drop/.test(row), row);
  assert.ok(/<button type="button" class="q-drop" data-f="drop-7" onclick="ntDrop\(7\)" title="Remove from the list" aria-label="Remove from the list: Convert">[\s\S]*<\/button>\s*<\/div>$/.test(row), row);
  const task = (status) => run(`qRowHtml({ id: 9, label: 'Convert', status: '${status}', started: 1, done: 0, total: 0, msg: '' })`);
  for (const status of ["done", "failed"]) {
    assert.ok(/<span class="q-ic">/.test(task(status)) && !/class="q-ic[^"]*q-drop/.test(task(status)), task(status));
    assert.ok(/<button type="button" class="q-drop" onclick="qDrop\(9\)" title="Remove from the list" aria-label="Remove from the list: Convert">[\s\S]*<\/button><\/div>$/.test(task(status)), task(status));
  }
  assert.ok(!task("running").includes("q-drop"), task("running"));
});

test("a failed read says so and Try again reads again; nothing here yet only after a read that worked", async () => {
  const run = noticesPage();
  const shown = () => run("M.innerHTML");
  run(`placeLayer = () => {};
    var M = { classList: { contains: (c) => c === 'ntpanel' }, innerHTML: '', querySelector: () => null, querySelectorAll: () => [], contains: () => false, focus() {} };
    var OK = false;
    fetch = async () => OK ? { ok: true, json: async () => ({ rev: 1, unread: 0, items: [] }) } : { ok: false, json: async () => ({ error: 'boom' }) };
    MENU = M; NT_LIST = null; var READ = ntLoad(M);`);
  assert.ok(shown().includes('role="status"') && shown().includes("Reading the list…") && !shown().includes("Nothing here yet"), shown());
  await run("READ");
  assert.ok(shown().includes("The list could not be read.") && shown().includes('onclick="ntRetry()">Try again'), shown());
  assert.ok(!shown().includes("Nothing here yet"), shown());
  await run("OK = true; ntLoad(M)");
  assert.ok(shown().includes("Nothing here yet") && !shown().includes("could not be read"), shown());
  // a read that fails later keeps the rows already shown
  await run("OK = false; NT_LIST = [{ id: 3, at: 1, kind: 'task', tone: 'ok', vars: { label: 'Convert' } }]; ntLoad(M)");
  assert.ok(shown().includes('data-nt="3"') && !shown().includes("could not be read"), shown());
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
  await goneChecks();
  await serverChecks();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
  catch { console.log("(temp folder left: " + tmp + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
