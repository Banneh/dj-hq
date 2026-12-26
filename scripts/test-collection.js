/* Offline checks of DJ HQ without a playlist (the whole-collection scope and its bulk runs) and of the
 * SoundCloud switch.
 *
 *   npm run test:collection
 *
 * The server runs in this process on a temp data folder; every request that would leave the computer is
 * answered by a stand-in fetch; audio is synthetic and nothing plays it. */
"use strict";
const assert = require("assert");
const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
// the server part must never find this computer's rekordbox
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "djhq-collection-")));
process.env.DJHQ_RB_DB = path.join(tmp, "no-rekordbox", "master.db");

// ---------------- the stand-in network ----------------

/** hosts of every request that would have left the computer */
const HOSTS = [];
const realFetch = globalThis.fetch;
/** how the stand-in answers an outside URL; null: 404 */
let outside = () => null;
const standIn = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return realFetch(input, init);
  HOSTS.push(url.hostname);
  const body = await outside(url, init);
  if (body instanceof Response) return body;
  const status = body === null ? 404 : 200;
  const text = body === null ? "" : typeof body === "string" ? body : JSON.stringify(body);
  return { ok: status === 200, status, url: String(url), headers: new Headers(), text: async () => text, json: async () => JSON.parse(text),
           arrayBuffer: async () => Buffer.from(text) };
};
/** like the real fetch: a 3xx with a Location is followed (up to 20 times) unless the caller asked for `redirect: "manual"` */
globalThis.fetch = async (input, init) => {
  let url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
  let res = await standIn(url, init);
  for (let n = 0; init?.redirect !== "manual" && res.status >= 300 && res.status < 400 && res.headers.get("location"); n++) {
    if (n >= 20) throw new TypeError("redirect count exceeded");
    url = new URL(res.headers.get("location"), url).toString();
    res = await standIn(url, res.status === 303 ? { ...init, method: "GET", body: undefined } : init);
  }
  return res;
};

const core = require("../dist/core");
const { startServer } = require("../dist/server");
const FFMPEG = require("ffmpeg-static");

// ---------------- the world ----------------

const DATA = path.join(tmp, "data");
const MUSIC = path.join(tmp, "music");
const INBOX = path.join(tmp, "downloads");   // the downloads folder: never this computer's own
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(INBOX, { recursive: true });
fs.mkdirSync(MUSIC, { recursive: true });
let tone = 300;
/** a synthetic track: its own tone, so no two files have the same audio */
function audio(name, args = [], secs = 30) {
  const p = path.join(MUSIC, name);
  execFileSync(FFMPEG, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${tone += 10}:d=${secs}`, ...args, p]);
  return p;
}
const F = {
  one: audio("Velour Static - One.wav"),
  two: audio("Velour Static - Two.wav"),
  flac: audio("Velour Static - Three.flac"),
  flac2: audio("Velour Static - Four.flac"),
  five: audio("05. Velour Static - Five.wav"),
  mp3: audio("Velour Static - Six.mp3"),
};
const ALL = Object.values(F).sort();
const sha = (p) => crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex");
const shas = () => Object.fromEntries(fs.readdirSync(MUSIC).sort().map((n) => [n, sha(path.join(MUSIC, n))]));
/** the files of MUSIC that are not as `before` had them (changed, gone or new), by name */
const touched = (before) => {
  const now = shas();
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((n) => before[n] !== now[n]).sort();
};

fs.writeFileSync(path.join(DATA, "state.json"), JSON.stringify({
  collection: { roots: [{ id: "r1", path: MUSIC, uid: "aaaaaaaaaaaa0001", subfolders: true }] },
  libraries: [], active: null, inbox_dir: INBOX,
}));

let base = "";
async function get(route) {
  const r = await realFetch(base + route);
  return r.json();
}
async function post(route, body = {}) {
  const r = await realFetch(base + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}
/** the request is refused with this error code */
async function refused(route, body, code) {
  const r = await post(route, body);
  assert.strictEqual(r.code, code, `${route} ${JSON.stringify(body)} answered ${JSON.stringify(r).slice(0, 300)}`);
}

let failed = 0, passed = 0;
const pending = [];
const test = (name, fn) => pending.push({ name, fn });

// ---------------- the whole collection ----------------

test("no playlist: the view is the whole collection, every file in it", async () => {
  const v = await get("/api/state");
  assert.deepStrictEqual([v.ready, v.scope, v.active, v.playlist, v.playlist_url, v.genre], [true, "all", null, null, null, ""]);
  assert.deepStrictEqual(v.tracks, []);
  assert.deepStrictEqual(v.loose.map((r) => r.path).sort(), ALL);
  assert.deepStrictEqual(v.local_files.map((r) => r.path).sort(), ALL);
  assert.deepStrictEqual([v.local_count, v.have, v.missing, v.untagged, v.renames, v.incompatible, v.seen_mark], [ALL.length, 0, 0, 0, 0, 0, 0]);
  assert.strictEqual(v.loose_untagged, v.loose.filter((r) => r.tagged === false).length);
  assert.strictEqual(v.incompatible_loose, v.loose.filter((r) => r.can_convert).length);
  assert.ok(v.incompatible_loose >= 2, "the FLAC files can be converted");
  assert.deepStrictEqual(v.art, { add: 0, left: v.art.left });
  assert.strictEqual(v.aiff.wav, 3);
  assert.ok(v.backup_dir.endsWith(path.join("originals", "_loose")), v.backup_dir);
});

test("what needs a playlist says so", async () => {
  for (const route of ["/api/art", "/api/refresh", "/api/seen", "/api/gone/forget"])
    await refused(route, {}, "scope_playlist");
  await refused("/api/art", { preview: true }, "scope_playlist");
  // the rekordbox XML takes every playlist, so the whole collection has it too
  const x = await post("/api/export-xml", {});
  assert.ok(!x.code && x.path && Array.isArray(x.playlists), JSON.stringify(x).slice(0, 300));
});

test("tags: without files nothing runs; with them only the named files are written", async () => {
  const before = shas();
  await refused("/api/tag", {}, "scope_files");
  await refused("/api/tag", { preview: true }, "scope_files");
  await refused("/api/tag", { all: true }, "scope_files");
  await refused("/api/tag", { files: [path.join(MUSIC, "not there.wav")] }, "scope_files");
  assert.deepStrictEqual(touched(before), []);
  assert.strictEqual((await post("/api/tag", { preview: true, files: [F.one] })).writes, 1);
  const v = await post("/api/tag", { files: [F.one, path.join(MUSIC, "not there.wav")] });
  assert.strictEqual(v.tag_report.done, 1, JSON.stringify(v.tag_report));
  assert.deepStrictEqual(touched(before), [path.basename(F.one)]);
  const w = await post("/api/tag", { only: F.two });
  assert.strictEqual(w.tag_report.done, 1, JSON.stringify(w.tag_report));
  assert.deepStrictEqual(touched(before), [path.basename(F.one), path.basename(F.two)].sort());
  assert.ok(fs.readdirSync(path.join(DATA, "originals", "_loose", "replaced")).length, "the copies are under originals/_loose");
});

test("convert: only the named file; its original goes under originals/_loose", async () => {
  const before = shas();
  await refused("/api/convert", {}, "scope_files");
  assert.deepStrictEqual(touched(before), []);
  const v = await post("/api/convert", { files: [F.flac] });
  assert.strictEqual(v.convert_report.done, 1, JSON.stringify(v.convert_report));
  assert.deepStrictEqual(touched(before), ["Velour Static - Three.aif", "Velour Static - Three.flac"]);
  assert.ok(v.backups >= 1, "the original can be restored");
});

test("WAV to AIFF: only the named files", async () => {
  await post("/api/settings", { aiff_auto: true });
  const before = shas();
  await refused("/api/aiff", { preview: true }, "scope_files");
  await refused("/api/aiff", {}, "scope_files");
  assert.deepStrictEqual(touched(before), []);
  assert.strictEqual((await post("/api/aiff", { preview: true, files: [F.two] })).wav, 1);
  const v = await post("/api/aiff", { files: [F.two] });
  assert.strictEqual(v.aiff_report.done, 1, JSON.stringify(v.aiff_report));
  assert.deepStrictEqual(touched(before), ["Velour Static - Two.aif", "Velour Static - Two.wav"]);
  // `only` is one file, as it is for tags and conversions
  const before2 = shas();
  assert.strictEqual((await post("/api/aiff", { preview: true, only: F.one })).wav, 1);
  const w = await post("/api/aiff", { only: F.one });
  assert.strictEqual(w.aiff_report && w.aiff_report.done, 1, JSON.stringify(w.aiff_report || w).slice(0, 300));
  assert.deepStrictEqual(touched(before2), ["Velour Static - One.aif", "Velour Static - One.wav"]);
});

test("rename: the plan and the run take the keys given, nothing without them", async () => {
  const before = shas();
  await refused("/api/rename", { pattern: "at", loose: true }, "scope_files");
  await refused("/api/rename", { pattern: "at", keys: [path.join(MUSIC, "not there.wav")] }, "scope_files");
  const plan = await post("/api/rename", { pattern: "at", keys: [F.five], preview: true });
  assert.deepStrictEqual(plan.items.map((it) => it.key), [F.five]);
  assert.deepStrictEqual(touched(before), []);
  const v = await post("/api/rename", { pattern: "at", keys: [F.five] });
  assert.strictEqual(v.rename_report.done, 1, JSON.stringify(v.rename_report));
  assert.deepStrictEqual(touched(before), [path.basename(plan.items[0].to), path.basename(F.five)].sort());
});

test("the collection is chosen in the sidebar and stays chosen when a playlist is removed", async () => {
  for (const n of [1, 2])
    core.STATE.libraries.push({ id: "lib" + n, uid: `b1b1b1b1b1b1000${n}`, dir: "", url: `https://soundcloud.com/velourstatic/sets/set-${n}`,
      playlist: { title: "Set " + n, url: `https://soundcloud.com/velourstatic/sets/set-${n}`, tracks: [] } });
  core.STATE.active = "lib1";
  core.saveState();
  let v = await get("/api/state");
  assert.deepStrictEqual([v.scope, v.active, v.playlist], ["playlist", "lib1", "Set 1"]);
  v = await post("/api/library", { op: "select", id: "_all" });
  assert.deepStrictEqual([v.scope, v.active, v.ready, core.STATE.active], ["all", null, true, "_all"]);
  v = await post("/api/library", { op: "select", id: "lib2" });
  assert.deepStrictEqual([v.scope, v.active], ["playlist", "lib2"]);
  await post("/api/library", { op: "select", id: "_all" });
  v = await post("/api/library", { op: "remove", id: "lib2" });
  assert.deepStrictEqual([v.scope, v.libraries.length, core.STATE.active], ["all", 1, "_all"]);
});

test("Mark all as seen can be undone while nothing marked the list since", async () => {
  await post("/api/library", { op: "select", id: "lib1" });
  const lib = core.STATE.libraries.find((l) => l.id === "lib1");
  lib.seen_mark = 1000;
  const v = await post("/api/seen", {});
  assert.deepStrictEqual(v.seen_was, { lib: "lib1", was: 1000, mark: lib.seen_mark });
  const back = await post("/api/seen", { undo: v.seen_was });
  assert.deepStrictEqual([back.unchanged, back.seen_mark, lib.seen_mark], [undefined, 1000, 1000]);
  // marked again in between: the old Undo changes nothing
  const first = await post("/api/seen", {});
  await new Promise((r) => setTimeout(r, 5));
  const second = await post("/api/seen", {});
  const old = await post("/api/seen", { undo: first.seen_was });
  assert.deepStrictEqual([old.unchanged, lib.seen_mark], [true, second.seen_was.mark]);
  const mark = second.seen_was.mark;
  for (const was of [-1, "0", null, undefined, mark, mark + 1]) await refused("/api/seen", { undo: { lib: "lib1", was, mark } }, "bad_request");
  assert.strictEqual(lib.seen_mark, mark);
  assert.strictEqual((await post("/api/seen", { undo: { lib: "no such playlist", was: 0, mark: 1 } })).unchanged, true);
});

test("the last playlist goes only through the wizard's setup removal", async () => {
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  try {
    const mk = (id, playlist, uid = "c1c1c1c1c1c10001") => ({ id, uid, dir: "", url: "https://soundcloud.com/velourstatic/sets/never", playlist });
    // without `setup` the last playlist stays, read or not
    core.STATE.libraries = [mk("libN", null)];
    core.STATE.active = "libN";
    core.saveState();
    await refused("/api/library", { op: "remove", id: "libN" }, "last_library");
    assert.deepStrictEqual([core.STATE.libraries.length, core.STATE.active], [1, "libN"]);
    // a last one with a snapshot stays even for the wizard
    core.STATE.libraries = [mk("libS", { title: "Read", url: "https://soundcloud.com/velourstatic/sets/never", tracks: [] })];
    core.STATE.active = "libS";
    core.saveState();
    await refused("/api/library", { op: "remove", id: "libS", setup: true }, "last_library");
    assert.deepStrictEqual([core.STATE.libraries.length, core.STATE.active], [1, "libS"]);
    // the wizard takes out a never-read last one, and the whole collection opens
    core.STATE.libraries = [mk("libN", null)];
    core.STATE.active = "libN";
    core.saveState();
    const v = await post("/api/library", { op: "remove", id: "libN", setup: true });
    assert.deepStrictEqual([v.scope, v.libraries.length, v.ready, core.STATE.libraries.length, core.STATE.active], ["all", 0, true, 0, "_all"]);
    assert.deepStrictEqual(core.STATE.setup_removed, ["c1c1c1c1c1c10001"], "the wizard's removal is remembered as this computer's own");
    core.STATE.setup_removed = undefined;
    // with another playlist left, `setup` changes nothing: the snapshot rule is not asked
    core.STATE.libraries = [mk("libN", null), mk("libS", { title: "Read", url: "x", tracks: [] }, "c1c1c1c1c1c10002")];
    core.STATE.active = "libN";
    core.saveState();
    await post("/api/library", { op: "remove", id: "libN", setup: true });
    assert.deepStrictEqual([core.STATE.libraries.map((l) => l.id), core.STATE.active], [["libS"], "libS"]);
    assert.strictEqual(core.STATE.setup_removed, undefined, "an ordinary removal is no local intent: sync takes it to the folder");
  } finally {
    core.STATE.setup_removed = undefined;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    core.saveState();
  }
});

// ---------------- SoundCloud off and on ----------------

// (a final dot names the same host: "cf-media.sndcdn.com." is SoundCloud's too)
const isSc = (h) => /(^|\.)(soundcloud\.com|sndcdn\.com)\.?$/i.test(h);
const scHosts = () => HOSTS.filter(isSc);
const SET1 = "https://soundcloud.com/velourstatic/sets/set-1";
const CID = "abcdefghijklmnopqrstuvwxyz123456";
/** made-up names that look like none of the collection's files */
const TITLE = { 101: "Amber Tide", 102: "Cobalt Orchard", 103: "Paper Comet", 105: "Quiet Meridian" };
/** a made-up api-v2 track with a Download button */
const apiTrack = (id) => ({ id, kind: "track", title: `Glass Lantern - ${TITLE[id]}`, permalink_url: `https://soundcloud.com/velourstatic/song-${id}`,
  duration: 30000, user: { username: "Glass Lantern", permalink: "velourstatic" }, downloadable: true, has_downloads_left: true, ...EDITED[id] });
/** track id -> what SoundCloud changed on the track meanwhile (a title, a purchase link) */
const EDITED = {};
/** track id -> the file name its Download button gives */
const DOWNLOADS = {};
/** a synthetic file outside the collection, a new one each time */
function audioFile() {
  const p = path.join(tmp, `tone-${++tone}.wav`);
  execFileSync(FFMPEG, ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=f=${tone}:d=30`, p]);
  return p;
}
/** the stand-in SoundCloud */
function soundcloud(url) {
  const h = url.hostname, p = url.pathname;
  if (h === "a-v2.sndcdn.com") return `var a={client_id:"${CID}"};`;
  if (h === "api-v2.soundcloud.com") {
    if (p === "/me") return { id: 7, username: "Me", permalink: "me" };
    if (p === "/users/7/likes") return { collection: [{ track: apiTrack(101) }, { track: apiTrack(102) }], next_href: null };
    if (p === "/tracks") return url.searchParams.get("ids").split(",").map(Number).map(apiTrack);
    if (p === "/search/tracks") return { collection: [apiTrack(103)] };
    if (p === "/resolve") return apiTrack(Number(/song-(\d+)/.exec(url.searchParams.get("url"))?.[1] || 101));
    const dl = /^\/tracks\/(\d+)\/download$/.exec(p);
    if (dl) return { redirectUri: `https://cf-media.sndcdn.com/${dl[1]}` };
  }
  // the file behind a Download button: the name the server gives it is in DOWNLOADS
  if (h === "cf-media.sndcdn.com") {
    const name = DOWNLOADS[p.slice(1)];
    return new Response(fs.readFileSync(audioFile()), { headers: { "content-type": "audio/wav", "content-disposition": `attachment; filename="${name}"` } });
  }
  if (h === "graph.soundcloud.com") return { data: { resolvePermalink: { buyModule: null } } };
  if (h === "soundcloud.com") {
    const hyd = [{ hydratable: "playlist", data: { id: "9", title: "Set 1", tracks: [{ id: 101 }, { id: 102 }] } }];
    return `<script src="https://a-v2.sndcdn.com/assets/1.js"></script><script>window.__sc_hydration = ${JSON.stringify(hyd)};</script>`;
  }
  return null;
}
/** the Discover view as the app hands it to the server: what was asked of it, and what its page plays */
const VIEW = { calls: [], playing: null };
const fakeSc = {
  show: async () => { VIEW.calls.push("show"); }, hide: () => { VIEW.calls.push("hide"); }, setBounds() {}, setKeys() {}, setUndoKey() {},
  navigate: () => { VIEW.calls.push("navigate"); }, back() {}, player: async () => ({ ok: true }),
  nowPlaying: async () => VIEW.playing, starting: () => null, captcha: async () => false, url: () => "",
  token: async () => { VIEW.calls.push("token"); return { state: "token", token: "a-session" }; }, signOut: async () => {},
  api: async (method, url) => {
    const u = new URL(url);
    HOSTS.push(u.hostname);
    const body = soundcloud(u);
    return body === null ? { status: 404, body: "" } : { status: 200, body: typeof body === "string" ? body : JSON.stringify(body) };
  },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** the link search, until it is done */
async function linkSearch() {
  await post("/api/bandcamp/start", { force: true });
  for (let i = 0; i < 600 && (await get("/api/bandcamp/progress")).running; i++) await sleep(100);
  assert.strictEqual((await get("/api/bandcamp/progress")).running, false, "the link search ended");
}

test("SoundCloud on: nothing stored reads as on, and the playlist is read from it", async () => {
  outside = soundcloud;
  const lib = core.STATE.libraries[0];
  lib.url = SET1;
  core.STATE.active = lib.id;
  core.saveState();
  let v = await get("/api/state");
  assert.deepStrictEqual([v.settings.sc_enabled, v.settings.sc_choice], [true, false]);
  v = await post("/api/refresh");
  assert.deepStrictEqual(v.tracks.map((t) => t.id), ["101", "102"], JSON.stringify(v).slice(0, 300));
  const likes = await post("/api/sc/likes");
  assert.strictEqual(likes.total, 2, JSON.stringify(likes).slice(0, 300));
  assert.ok(scHosts().length, "SoundCloud was asked");
});

test("SoundCloud off: no request reaches it, whatever is asked", async () => {
  const libs = core.STATE.libraries.length;
  let v = await post("/api/settings", { sc_enabled: false });
  assert.deepStrictEqual([v.settings.sc_enabled, v.settings.sc_choice, v.tracks.length], [false, true, 2]);
  HOSTS.length = 0;
  VIEW.calls.length = 0;
  await get("/api/state");
  await post("/api/rescan");
  assert.deepStrictEqual(await post("/api/sc/status"), { available: false, disabled: true });
  assert.deepStrictEqual(VIEW.calls, [], "the status poll leaves the view alone");
  for (const [route, body] of [["/api/refresh", {}], ["/api/sc/likes", {}], ["/api/sc/show", {}], ["/api/sc/nav", { action: "home" }],
    ["/api/sc/like", { url: SET1, on: true }], ["/api/buy-lookup", { ids: [101] }], ["/api/find-all", {}], ["/api/find", { file: F.mp3 }],
    ["/api/library", { op: "add", url: "https://soundcloud.com/velourstatic/sets/set-2" }],
    ["/api/fetch-link", { id: "101", url: "https://soundcloud.com/velourstatic/song-101" }]])
    await refused(route, body, "sc_disabled");
  assert.strictEqual(core.STATE.libraries.length, libs, "no playlist was added");
  await post("/api/sc/hide");
  await linkSearch();
  await post("/api/bandcamp/find", { id: 101 });
  assert.deepStrictEqual(scHosts(), []);
  assert.deepStrictEqual(VIEW.calls, ["hide"]);
  assert.ok(HOSTS.length, "Bandcamp was still asked");
});

test("SoundCloud on again: playlists and likes are read, with the session as it was", async () => {
  await post("/api/settings", { sc_enabled: true });
  HOSTS.length = 0;
  const v = await post("/api/refresh");
  assert.strictEqual(v.tracks.length, 2, JSON.stringify(v).slice(0, 300));
  const likes = await post("/api/sc/likes", { force: true });
  assert.strictEqual(likes.total, 2, JSON.stringify(likes).slice(0, 300));
  assert.ok(scHosts().length);
  assert.strictEqual((await post("/api/sc/status", { wait: true })).signed_in, true);
});

/** the stand-in answers `host` only once `release()` is called; `until()` waits for the request to arrive */
function hold(host) {
  let release, arrived = false;
  const gate = new Promise((r) => { release = r; });
  const prev = outside;
  outside = async (url, init) => {
    if (url.hostname !== host) return prev(url, init);
    arrived = true;
    await gate;
    return prev(url, init);
  };
  return {
    release: () => { outside = prev; release(); },
    until: async () => { for (let i = 0; i < 300 && !HOSTS.includes(host); i++) await sleep(10); assert.ok(HOSTS.includes(host), host + " was asked"); },
  };
}

test("SoundCloud turned off while a request waits for the client id: nothing goes out after it", async () => {
  // a search
  core.STATE.client_id = null;
  let h = hold("a-v2.sndcdn.com");
  HOSTS.length = 0;
  const search = core.scSearchTracks("Amber Tide").then(() => null, (e) => e);
  await h.until();
  await post("/api/settings", { sc_enabled: false });
  const mark = HOSTS.length;
  h.release();
  const err = await search;
  assert.strictEqual(err && err.code, "sc_disabled", String(err && err.stack || err));
  assert.deepStrictEqual(HOSTS.slice(mark).filter(isSc), [], "no SoundCloud host after the switch");
  await post("/api/settings", { sc_enabled: true });

  // a lookup through the GraphQL endpoint
  const lib = core.activeLib();
  lib.playlist.tracks.push({ id: "104", title: "Glass Lantern - Cobalt Orchard", user: "Glass Lantern", pub_artist: null, dur: 30000, url: songUrl(104), art: "", buy_url: null, sc_dl: false });
  core.STATE.client_id = null;
  h = hold("a-v2.sndcdn.com");
  HOSTS.length = 0;
  const look = post("/api/buy-lookup", { ids: [104] });
  await h.until();
  await post("/api/settings", { sc_enabled: false });
  const mark2 = HOSTS.length;
  h.release();
  const ans = await look;
  assert.strictEqual(ans.looked, 0, JSON.stringify(ans));
  assert.deepStrictEqual(HOSTS.slice(mark2).filter(isSc), [], "no SoundCloud host after the switch");
  lib.playlist.tracks.pop();
  await post("/api/settings", { sc_enabled: true });
  outside = soundcloud;
});

test("a direct download that redirects is checked at every hop against the SoundCloud switch", async () => {
  const lib = core.activeLib();
  const file = "https://files.example.net/free/106.wav";
  const row = { id: "106", title: "Glass Lantern - Paper Comet", user: "Glass Lantern", pub_artist: null, dur: 30000, url: songUrl(106), art: "",
                buy_url: file, buy_title: "Free Download", sc_dl: false };
  lib.playlist.tracks.push(row);
  const prev = outside;
  let target = "https://cf-media.sndcdn.com/106";
  outside = (url, init) => url.hostname === "files.example.net"
    ? new Response(null, { status: 302, headers: { location: target } }) : prev(url, init);
  DOWNLOADS["106"] = "redirected 106.wav";
  const saved = () => fs.readdirSync(INBOX).filter((n) => n.startsWith("redirected 106"));
  try {
    const on = await post("/api/fetch-link", { id: "106", url: file });
    assert.ok(on.file && path.basename(on.file) === "redirected 106.wav", JSON.stringify(on));
    assert.deepStrictEqual(saved(), ["redirected 106.wav"]);
    fs.unlinkSync(on.file);

    await post("/api/settings", { sc_enabled: false });
    HOSTS.length = 0;
    await refused("/api/fetch-link", { id: "106", url: file }, "sc_disabled");
    assert.deepStrictEqual(scHosts(), [], "the redirect to SoundCloud's host was not followed");
    assert.deepStrictEqual(saved(), []);
    // the same host written with a final dot is SoundCloud's too
    target = "https://cf-media.sndcdn.com./106";
    HOSTS.length = 0;
    await refused("/api/fetch-link", { id: "106", url: file }, "sc_disabled");
    assert.deepStrictEqual(scHosts(), [], "the redirect to the host with a final dot was not followed");
    assert.deepStrictEqual(saved(), []);
    target = "https://cf-media.sndcdn.com/106";
    await post("/api/settings", { sc_enabled: true });

    // a link that redirects to itself ends after a few hops with no file
    row.buy_url = "https://files.example.net/loop/106.wav";
    target = row.buy_url;
    HOSTS.length = 0;
    const loop = await post("/api/fetch-link", { id: "106", url: row.buy_url });
    assert.deepStrictEqual(loop, { file: null });
    assert.ok(HOSTS.length >= 5 && HOSTS.length <= 7, "a handful of hops: " + HOSTS.length);
  } finally {
    outside = prev;
    for (const n of saved()) fs.unlinkSync(path.join(INBOX, n));
    lib.playlist.tracks.pop();
    await post("/api/settings", { sc_enabled: true });
  }
});

test("a redirect of a SoundCloud request is checked against the switch before it is followed", async () => {
  core.STATE.client_id = CID;
  const prev = outside;
  // the first answer is a redirect to another address of SoundCloud's api
  outside = (url, init) => url.hostname === "api-v2.soundcloud.com" && url.pathname === "/search/tracks" && !url.searchParams.has("moved")
    ? new Response(null, { status: 302, headers: { location: url.toString() + "&moved=1" } }) : prev(url, init);
  try {
    // on: the redirect is followed to the answer
    HOSTS.length = 0;
    assert.deepStrictEqual((await core.scSearchTracks("Amber Tide")).map((t) => t.id), [103]);
    assert.strictEqual(scHosts().length, 2, "the request and its redirect");

    // turned off while the first answer is on its way: the redirect is not followed
    const h = hold("api-v2.soundcloud.com");
    HOSTS.length = 0;
    const search = core.scSearchTracks("Amber Tide").then(() => null, (e) => e);
    await h.until();
    await post("/api/settings", { sc_enabled: false });
    const mark = HOSTS.length;
    h.release();
    const err = await search;
    assert.strictEqual(err && err.code, "sc_disabled", String(err && err.stack || err));
    assert.deepStrictEqual(HOSTS.slice(mark).filter(isSc), [], "no SoundCloud host after the switch");
  } finally {
    outside = prev;
    await post("/api/settings", { sc_enabled: true });
  }
});

// ---------------- Discover, Likes and Downloads without a playlist ----------------

const songUrl = (id) => `https://soundcloud.com/velourstatic/song-${id}`;

test("no playlist: Likes show what the collection has", async () => {
  core.STATE.libraries = [];
  core.STATE.active = null;
  core.saveState();
  audio("Glass Lantern - Amber Tide.wav");
  core.collDirty();   // the folder watcher may not have said so yet
  await post("/api/rescan");
  const likes = await post("/api/sc/likes", { force: true });
  assert.deepStrictEqual(likes.tracks.map((t) => [t.id, !!t.have, t.in_playlist.length, t.in_active]), [["101", true, 0, false], ["102", false, 0, false]],
    JSON.stringify(likes).slice(0, 300));
  assert.strictEqual(likes.tracks[0].have.path, path.join(MUSIC, "Glass Lantern - Amber Tide.wav"));
});

test("the playing track comes with its links and the collection's file", async () => {
  VIEW.playing = { url: songUrl(101), title: "Glass Lantern - Amber Tide", artist: "Glass Lantern", playing: true, at: 1, of: 30 };
  let now = (await post("/api/sc/status", { wait: true })).now;
  assert.deepStrictEqual([now.id, now.have], ["101", { file: "Glass Lantern - Amber Tide.wav", path: path.join(MUSIC, "Glass Lantern - Amber Tide.wav"), lossy: false }]);
  assert.ok(now.links.some((l) => l.url === songUrl(101) && l.direct === "soundcloud"), JSON.stringify(now.links));
  VIEW.playing = { url: songUrl(105), title: "Glass Lantern - Quiet Meridian", artist: "Glass Lantern", playing: true, at: 1, of: 30 };
  now = (await post("/api/sc/status", { wait: true })).now;
  assert.deepStrictEqual([now.id, now.have], ["105", null]);
  VIEW.playing = null;
});

test("a quiet likes refresh keeps the tracks it knows, so a Free DL link still passes", async () => {
  const me = { id: 7, username: "Me", permalink: "me" };
  await post("/api/sc/likes", { force: true });   // 101 and 102, with their track data
  assert.ok(core.knownLink("102", songUrl(102)), "known after the Likes were read");
  const before = core.likedIdsCached(me).at;
  let reads = 0;
  const prev = outside;
  outside = (url, init) => { if (url.hostname === "api-v2.soundcloud.com" && url.pathname === "/users/7/likes") reads++; return prev(url, init); };
  const realNow = Date.now;
  DOWNLOADS["102"] = "quiet refresh 102.wav";
  let r;
  try {
    Date.now = () => realNow() + 10 * 60 * 1000;   // the list is older than its 5 minutes
    VIEW.playing = { url: songUrl(105), title: "Glass Lantern - Quiet Meridian", artist: "Glass Lantern", playing: true, at: 1, of: 30 };
    await post("/api/sc/status", { wait: true });
    for (let i = 0; i < 300 && !(reads && core.likedIdsCached(me).at !== before); i++) await sleep(10);
    assert.ok(reads >= 1 && core.likedIdsCached(me).at !== before, "the likes list was read again");
  } finally { Date.now = realNow; outside = prev; VIEW.playing = null; }
  assert.ok(core.knownLink("102", songUrl(102)), "the track data of 102 is still known");
  r = await post("/api/fetch-link", { id: "102", url: songUrl(102) });
  try { assert.ok(r.file, JSON.stringify(r)); }
  finally {
    if (r.file) { fs.unlinkSync(r.file); delete core.STATE.dl_origin[r.file]; }
    core.collDirty();
  }
});

test("Likes show SoundCloud's current track data after each read of the list", async () => {
  const me = { id: 7, username: "Me", permalink: "me" };
  const FREE = "https://files.example.net/loop/102.wav";
  const row102 = (l) => l.tracks.find((t) => t.id === "102");
  const prev = outside;
  let asked = 0;
  outside = (url, init) => { if (url.hostname === "api-v2.soundcloud.com" && url.pathname === "/tracks") asked++; return prev(url, init); };
  const realNow = Date.now;
  try {
    await post("/api/sc/likes", { force: true });
    assert.ok(!row102(await post("/api/sc/likes")).links.some((l) => l.url === FREE), "no Free DL link yet");
    // SoundCloud changed the track: a forced read shows it
    EDITED[102] = { title: "Glass Lantern - Cobalt Orchard (Renamed)", purchase_url: FREE, purchase_title: "Free Download" };
    let likes = await post("/api/sc/likes", { force: true });
    assert.ok(row102(likes).title.includes("Renamed") && row102(likes).links.some((l) => l.url === FREE), JSON.stringify(row102(likes)));
    // ... and so does the read of an older list that the app does quietly (the status poll), then the page's own
    EDITED[102] = { title: "Glass Lantern - Cobalt Orchard (Again)", purchase_url: FREE + "?v=2", purchase_title: "Free Download" };
    const before = core.likedIdsCached(me).at;
    try {
      Date.now = () => realNow() + 10 * 60 * 1000;   // the list is older than its 5 minutes
      VIEW.playing = { url: songUrl(105), title: "Glass Lantern - Quiet Meridian", artist: "Glass Lantern", playing: true, at: 1, of: 30 };
      await post("/api/sc/status", { wait: true });
      for (let i = 0; i < 300 && core.likedIdsCached(me).at === before; i++) await sleep(10);
      assert.notStrictEqual(core.likedIdsCached(me).at, before, "the likes list was read again");
    } finally { Date.now = realNow; VIEW.playing = null; }
    asked = 0;
    likes = await post("/api/sc/likes");
    assert.ok(asked >= 1, "the quiet read of the list is followed by a fetch of the tracks' data");
    assert.ok(row102(likes).title.includes("Again") && row102(likes).links.some((l) => l.url === FREE + "?v=2"), JSON.stringify(row102(likes)));
    // the page again within the five minutes: the data of this read is used
    asked = 0;
    await post("/api/sc/likes");
    await post("/api/sc/likes");
    assert.strictEqual(asked, 0, "no second fetch for the same read of the list");
  } finally {
    Date.now = realNow; outside = prev; VIEW.playing = null;
    delete EDITED[102];
    await post("/api/sc/likes", { force: true });
  }
});

test("the scan says how far it is", async () => {
  const p = await post("/api/scan/progress");
  assert.strictEqual(p.busy, false);
  assert.ok(p.found >= ALL.length, JSON.stringify(p));
  assert.ok(p.probed >= 0 && p.probed <= p.found);
});

test("no playlist: a Free DL goes through Downloads into the collection, known as its track", async () => {
  DOWNLOADS[105] = "somebody upload 105.wav";   // the playing track, in no list
  DOWNLOADS[102] = "xq 7741.wav";               // a liked track, under a name that says nothing
  for (const id of [105, 102]) {
    const r = await post("/api/fetch-link", { id: String(id), url: songUrl(id) });
    assert.ok(r.file, `${id}: ${JSON.stringify(r)}`);
  }
  const inbox = await post("/api/inbox");
  assert.deepStrictEqual([inbox.items.length, inbox.unmatched.map((u) => u.name).sort()], [0, [DOWNLOADS[105], DOWNLOADS[102]].sort()]);
  // each download names the track it was started for, with no playlist to match it in; one with no record says null
  const plain = path.join(INBOX, "no record 1.wav");
  fs.copyFileSync(audioFile(), plain);
  const dlTrack = (list) => Object.fromEntries(list.map((u) => [u.name, u.dl_track]));
  assert.deepStrictEqual(dlTrack((await post("/api/inbox")).unmatched),
                         { [DOWNLOADS[105]]: "105", [DOWNLOADS[102]]: "102", "no record 1.wav": null });
  await post("/api/inbox/hide", { file: DOWNLOADS[105], hidden: true });
  await post("/api/inbox/hide", { file: "no record 1.wav", hidden: true });
  const hid = await post("/api/inbox");
  assert.deepStrictEqual(dlTrack(hid.hidden), { [DOWNLOADS[105]]: "105", "no record 1.wav": null });
  await post("/api/inbox/hide", { file: DOWNLOADS[105], hidden: false });
  await post("/api/inbox/hide", { file: "no record 1.wav", hidden: false });
  fs.unlinkSync(plain);
  core.collDirty();
  assert.strictEqual((await post("/api/inbox-find", { file: DOWNLOADS[105] })).candidates.length, 1);
  const all = await post("/api/inbox-move-all");
  assert.strictEqual(all.inbox_report.done, 0, "nothing is matched, so nothing moves by itself");
  for (const id of [105, 102]) {
    const v = await post("/api/inbox-move", { file: DOWNLOADS[id] });
    const at = v.move_report?.key;   // the collection's move target; "AIFF instead of WAV" is on since above
    assert.ok(at && fs.existsSync(at) && path.dirname(at) === MUSIC, JSON.stringify(v.move_report || v).slice(0, 300));
    assert.deepStrictEqual([core.STATE.found["x:" + at].id, core.STATE.found["x:" + at].url], [String(id), songUrl(id)]);
  }
  const likes = await post("/api/sc/likes");
  assert.strictEqual(likes.tracks[1].have?.path, path.join(MUSIC, "xq 7741.aif"), "moved in: the next check has it");
});

test("no playlist: a Free DL whose name a collection file has shows in Downloads and moves in under a free name", async () => {
  outside = soundcloud;
  await post("/api/sc/likes", { force: true });   // 102 is liked: the record can name it
  const already = (await post("/api/inbox")).already;
  const master = audio("Master.wav");
  core.collDirty();
  await post("/api/rescan");
  const dl = path.join(INBOX, "Master.wav");
  fs.copyFileSync(audioFile(), dl);
  const origins = core.STATE.dl_origin || (core.STATE.dl_origin = {});
  const record = () => { origins[dl] = { track: "102", url: songUrl(102), at: 1 }; core.collDirty(); };
  const names = (list) => list.map((u) => u.name);
  const was = sha(master);
  let moved = null;
  try {
    // a record: a new recording that shares the name is shown with its track, and nothing offers to move it
    record();
    let inbox = await post("/api/inbox");
    const row = inbox.unmatched.find((u) => u.name === "Master.wav");
    assert.ok(row, "Master.wav is listed: " + JSON.stringify(inbox.unmatched));
    assert.strictEqual(row.dl_track, "102");
    assert.strictEqual(inbox.already, already, "it is not counted as already there");
    assert.ok(!inbox.items.some((i) => i.name === "Master.wav"), "no row to move in by itself");
    // the record gone: the name says it is there already
    delete origins[dl];
    core.collDirty();
    inbox = await post("/api/inbox");
    assert.strictEqual(inbox.already, already + 1, "counted as already there");
    assert.ok(!names(inbox.unmatched).includes("Master.wav") && !names(inbox.hidden).includes("Master.wav"), "and not listed");
    // the record back: it moves in under a free name, the collection's own file is not touched
    record();
    const v = await post("/api/inbox-move", { file: "Master.wav" });
    moved = v.move_report?.key;
    assert.ok(moved && fs.existsSync(moved), JSON.stringify(v.move_report || v).slice(0, 300));
    assert.match(path.basename(moved), /^Master \(2\)\.(wav|aif)$/);
    assert.strictEqual(core.STATE.found["x:" + moved]?.id, "102", "known as the liked track");
    assert.strictEqual(sha(master), was, "the collection's Master.wav is unchanged");
    assert.ok(!fs.existsSync(dl), "the download left the folder");
  } finally {
    if (moved) { try { fs.unlinkSync(moved); } catch {} delete core.STATE.found["x:" + moved]; delete origins[moved]; }
    delete origins[dl];
    try { fs.unlinkSync(dl); } catch {}
    fs.unlinkSync(master);
    core.collDirty();
    await post("/api/rescan");
  }
});

test("a Free DL is remembered as the track it was started for, though the player moves on meanwhile", async () => {
  DOWNLOADS[105] = "held 105.wav";
  VIEW.playing = { url: songUrl(105), title: "Glass Lantern - Quiet Meridian", artist: "Glass Lantern", playing: true, at: 1, of: 30 };
  assert.strictEqual((await post("/api/sc/status", { wait: true })).now.id, "105");
  const h = hold("cf-media.sndcdn.com");
  const dl = post("/api/fetch-link", { id: "105", url: songUrl(105) });
  await h.until();
  VIEW.playing = { url: songUrl(101), title: "Glass Lantern - Amber Tide", artist: "Glass Lantern", playing: true, at: 1, of: 30 };
  assert.strictEqual((await post("/api/sc/status", { wait: true })).now.id, "101", "the player moved on");
  h.release();
  const r = await dl;
  VIEW.playing = null;
  try {
    assert.ok(r.file, JSON.stringify(r));
    const o = core.STATE.dl_origin[path.join(core.inboxDir(), "held 105.wav")];
    assert.ok(o, "the download has its record: " + JSON.stringify(core.STATE.dl_origin));
    assert.deepStrictEqual([o.track, o.url, o.of && o.of.id], ["105", songUrl(105), "105"]);
  } finally {
    if (r.file) fs.unlinkSync(r.file);
    delete core.STATE.dl_origin[path.join(core.inboxDir(), "held 105.wav")];
  }
});

test("a download record from 3.x (no snapshot of the track) is resolved when it moves in, else it moves with the file", async () => {
  outside = soundcloud;
  await post("/api/sc/likes", { force: true });
  const old = (name, track) => {
    const f = path.join(INBOX, name);
    fs.copyFileSync(audioFile(), f);
    (core.STATE.dl_origin || (core.STATE.dl_origin = {}))[f] = { track: String(track), url: songUrl(track), at: 1 };
    core.collDirty();
    return f;
  };
  old("liked 102 old.wav", 102);
  old("nowhere 999 old.wav", 999);
  let v = await post("/api/inbox-move", { file: "liked 102 old.wav" });
  let at = v.move_report && v.move_report.key;
  assert.ok(at && fs.existsSync(at), JSON.stringify(v.move_report || v).slice(0, 300));
  assert.strictEqual(core.STATE.found["x:" + at] && core.STATE.found["x:" + at].id, "102", "the liked track is found from the Likes");
  v = await post("/api/inbox-move", { file: "nowhere 999 old.wav" });
  at = v.move_report && v.move_report.key;
  assert.ok(at && fs.existsSync(at), JSON.stringify(v.move_report || v).slice(0, 300));
  assert.ok(!core.STATE.found["x:" + at], "nothing to make a found record from");
  assert.deepStrictEqual(core.STATE.dl_origin[at], { track: "999", url: songUrl(999), at: 1 }, "the origin moved with the file");
});

test("a 3.x download moved into the collection before the likes were read counts as the track's file", async () => {
  outside = soundcloud;
  await post("/api/sc/likes", { force: true });   // 103 is not liked yet
  const f = path.join(INBOX, "zzz qqq old.wav");
  fs.copyFileSync(audioFile(), f);
  (core.STATE.dl_origin || (core.STATE.dl_origin = {}))[f] = { track: "103", url: songUrl(103), at: 1 };
  core.collDirty();
  const v = await post("/api/inbox-move", { file: "zzz qqq old.wav" });
  const at = v.move_report && v.move_report.key;
  assert.ok(at && fs.existsSync(at), JSON.stringify(v.move_report || v).slice(0, 300));
  assert.ok(!core.STATE.found["x:" + at], "no found record: the track was not known when the file moved in");
  outside = (url, init) => url.hostname === "api-v2.soundcloud.com" && url.pathname === "/users/7/likes"
    ? { collection: [101, 102, 103].map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(url, init);
  try {
    const likes = await post("/api/sc/likes", { force: true });
    const row = likes.tracks.find((t) => t.id === "103");
    assert.ok(row && row.have, "103 shows as have: " + JSON.stringify(likes.tracks.map((t) => [t.id, !!t.have])));
    assert.strictEqual(row.have.path, at);
  } finally { outside = soundcloud; }
  await post("/api/sc/likes", { force: true });
});

test("a file's found record beats its download record and its name in Likes and for the playing track", async () => {
  // a collection file that came in as the Free DL of 107 (and is named like it), then pointed at 104 by hand
  const name = "Glass Lantern - Velvet Orbit.wav";
  const f = audio(name);
  core.collDirty();
  (core.STATE.dl_origin || (core.STATE.dl_origin = {}))[f] = { track: "107", url: songUrl(107), at: 1 };
  TITLE[104] = "Harbor Light";
  TITLE[107] = "Velvet Orbit";
  const liked = (...ids) => (outside = (url, init) => url.hostname === "api-v2.soundcloud.com" && url.pathname === "/users/7/likes"
    ? { collection: ids.map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(url, init));
  const haveOf = (likes, id) => likes.tracks.find((t) => t.id === String(id))?.have?.path || null;
  try {
    await post("/api/rescan");
    // before any found record the download record gives the file to 107
    liked(101, 102, 107);
    assert.strictEqual(haveOf(await post("/api/sc/likes", { force: true }), 107), f, "the download record says 107");
    await post("/api/found", { file: f, track: { id: 104, url: songUrl(104), title: "Harbor Light", user: "Glass Lantern", dur: 30 } });
    assert.strictEqual(core.STATE.found["x:" + f].id, "104");
    // 104 is not liked: the file is nobody's in the list, not 107's by its record and not by its name either
    let likes = await post("/api/sc/likes", { force: true });
    assert.deepStrictEqual(likes.tracks.map((t) => t.id), ["101", "102", "107"]);
    assert.strictEqual(haveOf(likes, 107), null, "the found record names another track: 107 has no file");
    for (const t of likes.tracks) assert.notStrictEqual(t.have?.path, f, "no row has the file");
    VIEW.playing = { url: songUrl(107), title: "Glass Lantern - Velvet Orbit", artist: "Glass Lantern", playing: true, at: 1, of: 30 };
    const now = (await post("/api/sc/status", { wait: true })).now;
    assert.deepStrictEqual([now.id, now.have], ["107", null], "the playing 107 is not given the file either");
    VIEW.playing = null;
    // once 104 is liked, its row has the file
    liked(101, 102, 107, 104);
    likes = await post("/api/sc/likes", { force: true });
    assert.strictEqual(haveOf(likes, 104), f, "104 has its file");
    assert.strictEqual(haveOf(likes, 107), null);
  } finally {
    VIEW.playing = null;
    outside = soundcloud;
    delete TITLE[104];
    delete TITLE[107];
    delete core.STATE.found["x:" + f];
    delete core.STATE.dl_origin[f];
    fs.unlinkSync(f);
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

test("a file's found record beats a playlist's automatic match of the file in Likes", async () => {
  // the file is named like 107, which a playlist has, and the user pointed it at 104 by hand
  const name = "Glass Lantern - Velvet Orbit.wav";
  const f = audio(name);
  TITLE[104] = "Harbor Light";
  TITLE[107] = "Velvet Orbit";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  const url = "https://soundcloud.com/velourstatic/sets/play-p";
  const t107 = { id: "107", title: "Glass Lantern - Velvet Orbit", user: "Glass Lantern", pub_artist: "Glass Lantern", dur: 30, url: songUrl(107), art: "", added: 0 };
  core.STATE.libraries = [{ id: "libP", uid: "d1d1d1d1d1d10001", dir: "", url, playlist: { title: "P", url, tracks: [t107] }, seen_mark: 1000, acq_init: true }];
  core.STATE.active = "libP";
  core.saveState();
  core.collDirty();
  const liked = (...ids) => (outside = (u, init) => u.hostname === "api-v2.soundcloud.com" && u.pathname === "/users/7/likes"
    ? { collection: ids.map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(u, init));
  const row = (likes, id) => likes.tracks.find((t) => t.id === String(id));
  try {
    await post("/api/rescan");
    liked(101, 102, 107, 104);
    let likes = await post("/api/sc/likes", { force: true });
    assert.strictEqual(row(likes, 107)?.have?.path, f, "the playlist gives the file to 107: " + JSON.stringify(row(likes, 107)));
    assert.deepStrictEqual(row(likes, 107).in_playlist, ["P"]);
    await post("/api/found", { file: f, track: { id: 104, url: songUrl(104), title: "Harbor Light", user: "Glass Lantern", dur: 30 } });
    assert.strictEqual(core.STATE.found["x:" + f].id, "104");
    likes = await post("/api/sc/likes", { force: true });
    assert.strictEqual(row(likes, 104)?.have?.path, f, "104 has the file its found record names: " + JSON.stringify(likes.tracks.map((t) => [t.id, t.have?.path])));
    assert.strictEqual(row(likes, 107).have, null, "107 has none");
    assert.deepStrictEqual(row(likes, 107).in_playlist, ["P"], "107 is still on its playlist");
  } finally {
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    delete TITLE[104];
    delete TITLE[107];
    delete core.STATE.found["x:" + f];
    fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

/** a playlist of `rows` (tracks as the API's) on the collection, for the Likes tests */
let playlistN = 0;
const playlistOf = (id, title, rows) => {
  const url = "https://soundcloud.com/velourstatic/sets/play-" + id;
  const track = (t) => ({ id: t.id, title: t.title, user: "Glass Lantern", pub_artist: "Glass Lantern", dur: t.dur || 30000, url: songUrl(t.id), art: "", added: 0, ...(t.was ? { was: t.was } : {}) });
  return { id, uid: "d1d1d1d1d1d1" + String(++playlistN).padStart(4, "0"), dir: "", url,
           playlist: { title, url, tracks: rows.map(track) }, seen_mark: 1000, acq_init: true };
};

/** the file the Discover bar gives the track it plays (null: none) */
async function playingHave(id) {
  VIEW.playing = { url: songUrl(id), title: `Glass Lantern - ${TITLE[id]}`, artist: "Glass Lantern", playing: true, at: 1, of: 30 };
  try {
    const now = (await post("/api/sc/status", { wait: true })).now;
    assert.strictEqual(now.id, String(id), "the bar plays " + id);
    return now.have ? now.have.path : null;
  } finally { VIEW.playing = null; }
}

test("a file pinned to a track belongs to that track in Likes on every refresh (U59)", async () => {
  // P has 107 (named like the file), Q has 104; the file is pointed at 104, which is only on Q
  const f = audio("Glass Lantern - Velvet Orbit.wav");
  TITLE[104] = "Harbor Light";
  TITLE[107] = "Velvet Orbit";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  core.STATE.libraries = [playlistOf("libP", "P", [{ id: "107", title: "Glass Lantern - Velvet Orbit", dur: 30 }]),
                          playlistOf("libQ", "Q", [{ id: "104", title: "Glass Lantern - Harbor Light" }])];
  core.STATE.active = "libP";
  core.saveState();
  core.collDirty();
  outside = (u, init) => u.hostname === "api-v2.soundcloud.com" && u.pathname === "/users/7/likes"
    ? { collection: [101, 102, 107, 104].map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(u, init);
  const row = (likes, id) => likes.tracks.find((t) => t.id === String(id));
  const twice = async (what) => {
    for (const n of [1, 2]) {
      const likes = await post("/api/sc/likes", { force: true });
      assert.strictEqual(row(likes, 104)?.have?.path, f, `${what}, refresh ${n}: 104 has the file: ` + JSON.stringify(likes.tracks.map((t) => [t.id, t.have?.path])));
      assert.strictEqual(row(likes, 107).have, null, `${what}, refresh ${n}: 107 has none`);
      // the bar says the same
      assert.strictEqual(await playingHave(104), f, `${what}, refresh ${n}: the bar gives 104 the file`);
      assert.strictEqual(await playingHave(107), null, `${what}, refresh ${n}: the bar gives 107 none`);
    }
  };
  try {
    await post("/api/rescan");
    assert.strictEqual(row(await post("/api/sc/likes", { force: true }), 107)?.have?.path, f, "the playlist gives the file to 107");
    // (1) by the found record, which the playlist Q turns into a pin when it is built
    await post("/api/found", { file: f, track: { id: 104, url: songUrl(104), title: "Harbor Light", user: "Glass Lantern", dur: 30 } });
    await post("/api/library", { op: "select", id: "libQ" });
    assert.strictEqual(core.STATE.assigned["104"], f, "Q holds the file as a pin of 104");
    assert.strictEqual(core.STATE.found["x:" + f], undefined, "and the found record is gone");
    await post("/api/library", { op: "select", id: "libP" });
    await twice("a pin made from a found record");
    // (2) by a pin made in Q
    delete core.STATE.assigned["104"];
    await post("/api/library", { op: "select", id: "libQ" });
    await post("/api/assign", { id: 104, file: f });
    assert.strictEqual(core.STATE.assigned["104"], f);
    await post("/api/library", { op: "select", id: "libP" });
    await twice("a pin made in Q");
  } finally {
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    delete TITLE[104];
    delete TITLE[107];
    delete core.STATE.found["x:" + f];
    delete core.STATE.assigned["104"];
    delete core.STATE.by_hand["104"];
    fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

test("a liked reupload of a downloaded track shows the file as its playlist does (U71)", async () => {
  // the file came in as the Free DL of 107; playlist R lists the reupload 108 in its place
  const f = audio("Glass Lantern - Velvet Orbit.wav");
  TITLE[107] = "Velvet Orbit";
  TITLE[108] = "Velvet Orbit";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  core.STATE.libraries = [playlistOf("libR", "R", [{ id: "108", title: "Glass Lantern - Velvet Orbit",
                                                     was: [{ id: "107", at: 1, names: ["Glass Lantern - Velvet Orbit"] }] }])];
  core.STATE.active = "libR";
  (core.STATE.dl_origin || (core.STATE.dl_origin = {}))[f] = { track: "107", url: songUrl(107), at: 1 };
  core.saveState();
  core.collDirty();
  outside = (u, init) => u.hostname === "api-v2.soundcloud.com" && u.pathname === "/users/7/likes"
    ? { collection: [101, 102, 108].map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(u, init);
  try {
    await post("/api/rescan");
    const view = await post("/api/library", { op: "select", id: "libR" });
    const mine = view.tracks.find((t) => t.id === "108");
    assert.ok(mine?.have && mine.path === f, "the playlist gives the file to 108: " + JSON.stringify(mine));
    for (const n of [1, 2]) {
      const likes = await post("/api/sc/likes", { force: true });
      const r = likes.tracks.find((t) => t.id === "108");
      assert.strictEqual(r?.have?.path, f, `refresh ${n}: 108 has the file: ` + JSON.stringify(likes.tracks.map((t) => [t.id, t.have?.path])));
    }
    assert.strictEqual(await playingHave(108), f, "the bar gives 108 the file too");
  } finally {
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    delete TITLE[107];
    delete TITLE[108];
    delete core.STATE.dl_origin[f];
    fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

test("a file the reupload's row said no to stays out of Likes and the bar (U73)", async () => {
  // the file is the old upload 107's pin; playlist R lists the reupload 108, which uses it until the user says no
  const f = audio("Glass Lantern - Velvet Orbit.wav");
  TITLE[107] = "Velvet Orbit";
  TITLE[108] = "Velvet Orbit";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  core.STATE.libraries = [playlistOf("libR", "R", [{ id: "108", title: "Glass Lantern - Velvet Orbit",
                                                     was: [{ id: "107", at: 1, names: ["Glass Lantern - Velvet Orbit"] }] }])];
  core.STATE.active = "libR";
  core.STATE.assigned["107"] = f;
  core.STATE.by_hand["107"] = true;
  core.saveState();
  core.collDirty();
  outside = (u, init) => u.hostname === "api-v2.soundcloud.com" && u.pathname === "/users/7/likes"
    ? { collection: [101, 102, 108].map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(u, init);
  const names = (likes) => JSON.stringify(likes.tracks.map((t) => [t.id, t.have?.path]));
  try {
    await post("/api/rescan");
    const view = await post("/api/library", { op: "select", id: "libR" });
    assert.strictEqual(view.tracks.find((t) => t.id === "108")?.path, f, "the row has the old upload's file");
    let likes = await post("/api/sc/likes", { force: true });
    assert.strictEqual(likes.tracks.find((t) => t.id === "108")?.have?.path, f, "Likes agree: " + names(likes));
    const after = await post("/api/assign", { id: 108, reject: f });
    const mine = after.tracks.find((t) => t.id === "108");
    assert.ok(!mine.have && !mine.path, "the row has no file after Not this file: " + JSON.stringify(mine));
    assert.strictEqual(core.STATE.assigned["107"], f, "the old upload keeps its pin");
    for (const n of [1, 2]) {
      likes = await post("/api/sc/likes", { force: true });
      assert.strictEqual(likes.tracks.find((t) => t.id === "108").have, null, `refresh ${n}: 108 has no file: ` + names(likes));
      for (const t of likes.tracks) assert.notStrictEqual(t.have?.path, f, `refresh ${n}: no row has the file`);
    }
    assert.strictEqual(await playingHave(108), null, "the bar gives 108 no file");
  } finally {
    VIEW.playing = null;
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    delete TITLE[107];
    delete TITLE[108];
    delete core.STATE.assigned["107"];
    delete core.STATE.by_hand["107"];
    delete core.STATE.rejected["108"];
    fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

test("a file a row said no to is not given to it by its name (U73)", async () => {
  // playlist P lists 107, the file is named like it and has no record
  const f = audio("Glass Lantern - Velvet Orbit.wav");
  TITLE[107] = "Velvet Orbit";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  core.STATE.libraries = [playlistOf("libP", "P", [{ id: "107", title: "Glass Lantern - Velvet Orbit" }])];
  core.STATE.active = "libP";
  core.saveState();
  core.collDirty();
  outside = (u, init) => u.hostname === "api-v2.soundcloud.com" && u.pathname === "/users/7/likes"
    ? { collection: [101, 102, 107].map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(u, init);
  try {
    await post("/api/rescan");
    const view = await post("/api/library", { op: "select", id: "libP" });
    assert.strictEqual(view.tracks.find((t) => t.id === "107")?.path, f, "the row has the file");
    await post("/api/assign", { id: 107, reject: f });
    const likes = await post("/api/sc/likes", { force: true });
    assert.strictEqual(likes.tracks.find((t) => t.id === "107").have, null, "107 has no file: " + JSON.stringify(likes.tracks.map((t) => [t.id, t.have?.path])));
    assert.strictEqual(await playingHave(107), null, "the bar gives 107 no file");
  } finally {
    VIEW.playing = null;
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    delete TITLE[107];
    delete core.STATE.rejected["107"];
    fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

test("a listed 3.x Free DL under another name is the track's file in Likes and on the bar (U28)", async () => {
  // playlist F lists 109; the file came in under a name no playlist match finds, and only its Free DL record names the track
  const f = audio("zzz qqq 109.wav");
  TITLE[109] = "Paper Lantern";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  core.STATE.libraries = [playlistOf("libF", "F", [{ id: "109", title: "Glass Lantern - Paper Lantern" }])];
  core.STATE.active = "libF";
  (core.STATE.dl_origin || (core.STATE.dl_origin = {}))[f] = { track: "109", url: songUrl(109), at: 1 };
  core.saveState();
  core.collDirty();
  outside = (u, init) => u.hostname === "api-v2.soundcloud.com" && u.pathname === "/users/7/likes"
    ? { collection: [101, 102, 109].map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(u, init);
  const names = (likes) => JSON.stringify(likes.tracks.map((t) => [t.id, t.have?.path]));
  try {
    await post("/api/rescan");
    const view = await post("/api/library", { op: "select", id: "libF" });
    assert.ok(!view.tracks.find((t) => t.id === "109")?.path, "the playlist's own match leaves 109 without a file");
    for (const n of [1, 2]) {
      const likes = await post("/api/sc/likes", { force: true });
      assert.strictEqual(likes.tracks.find((t) => t.id === "109")?.have?.path, f, `refresh ${n}: 109 has the file: ` + names(likes));
    }
    assert.strictEqual(await playingHave(109), f, "the bar gives 109 the file");
    // SoundCloud renamed the track: the record still names it
    TITLE[109] = "Paper Lantern (Remastered)";
    const renamed = await post("/api/sc/likes", { force: true });
    assert.strictEqual(renamed.tracks.find((t) => t.id === "109")?.have?.path, f, "renamed: 109 has the file: " + names(renamed));
    assert.strictEqual(await playingHave(109), f, "renamed: the bar gives 109 the file");
    // set to missing by hand: no file, neither in Likes nor on the bar
    core.STATE.overrides["109"] = "missing";
    const gone = await post("/api/sc/likes", { force: true });
    assert.strictEqual(gone.tracks.find((t) => t.id === "109").have, null, "missing by hand: 109 has no file: " + names(gone));
    assert.strictEqual(await playingHave(109), null, "missing by hand: the bar gives 109 none");
  } finally {
    VIEW.playing = null;
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    delete TITLE[109];
    delete core.STATE.dl_origin[f];
    delete core.STATE.overrides["109"];
    fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

test("a liked track renamed on SoundCloud finds its file by the new title while the playlist has the old (U28)", async () => {
  const f = audio("Glass Lantern - Copper Skyline.wav");
  TITLE[110] = "Copper Skyline";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  core.STATE.libraries = [playlistOf("libG", "G", [{ id: "110", title: "Glass Lantern - Old Harbor" }])];
  core.STATE.active = "libG";
  core.saveState();
  core.collDirty();
  outside = (u, init) => u.hostname === "api-v2.soundcloud.com" && u.pathname === "/users/7/likes"
    ? { collection: [101, 102, 110].map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(u, init);
  try {
    await post("/api/rescan");
    const view = await post("/api/library", { op: "select", id: "libG" });
    assert.ok(!view.tracks.find((t) => t.id === "110")?.path, "the playlist's own match leaves 110 without a file");
    const likes = await post("/api/sc/likes", { force: true });
    assert.strictEqual(likes.tracks.find((t) => t.id === "110")?.have?.path, f, "110 has the file: " + JSON.stringify(likes.tracks.map((t) => [t.id, t.have?.path])));
    assert.strictEqual(await playingHave(110), f, "the bar gives 110 the file");
  } finally {
    VIEW.playing = null;
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    delete TITLE[110];
    fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

test("the bar does not claim an uncertain playlist match (U77)", async () => {
  // playlist H lists 111; the file's name only half fits, so the view says "Check file"
  const f = audio("Glass Lantern - Harbor Lights Extended Mix Remaster.wav");
  TITLE[111] = "Harbor Light";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  core.STATE.libraries = [playlistOf("libH", "H", [{ id: "111", title: "Glass Lantern - Harbor Light" }])];
  core.STATE.active = "libH";
  core.saveState();
  core.collDirty();
  outside = (u, init) => u.hostname === "api-v2.soundcloud.com" && u.pathname === "/users/7/likes"
    ? { collection: [101, 102, 111].map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(u, init);
  try {
    await post("/api/rescan");
    const view = await post("/api/library", { op: "select", id: "libH" });
    const row = view.tracks.find((t) => t.id === "111");
    assert.ok(row?.path === f && row.check_match === true && row.score < 0.85, "the view has the file as a doubt: " + JSON.stringify(row));
    assert.strictEqual(await playingHave(111), null, "the bar does not claim the uncertain match");
    // a pin is sure
    await post("/api/assign", { id: 111, file: f });
    assert.strictEqual(await playingHave(111), f, "the bar gives a pinned file");
  } finally {
    VIEW.playing = null;
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    delete TITLE[111];
    delete core.STATE.assigned["111"];
    delete core.STATE.by_hand["111"];
    fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

/** the same as playingHave for Likes: the file the track has in the likes list (null: none) */
async function likesHave(id) {
  const likes = await post("/api/sc/likes", { force: true });
  return likes.tracks.find((t) => t.id === String(id))?.have?.path || null;
}
/** the liked list `ids` stand in (the stand-in SoundCloud's likes) */
const likedIds = (...ids) => (outside = (u, init) => u.hostname === "api-v2.soundcloud.com" && u.pathname === "/users/7/likes"
  ? { collection: ids.map((id) => ({ track: apiTrack(id) })), next_href: null } : soundcloud(u, init));

test("Your Likes says how many likes were checked, only when there are more than a list is read to", async () => {
  /** the stand-in account likes n tracks; more: SoundCloud has a further page */
  const likes = (n, more) => (outside = (u, init) => u.hostname === "api-v2.soundcloud.com" && u.pathname === "/users/7/likes"
    ? { collection: Array.from({ length: n }, (_, i) => ({ track: apiTrack(5000 + i) })),
        next_href: more ? "https://api-v2.soundcloud.com/users/7/likes?offset=next" : null }
    : soundcloud(u, init));
  try {
    for (const [n, more, capped] of [[1000, true, 1000], [1001, false, 1000], [1000, false, 0], [3, false, 0], [0, false, 0]]) {
      likes(n, more);
      assert.strictEqual((await post("/api/sc/likes", { force: true })).capped, capped, `${n} likes${more ? " and more" : ""}`);
    }
  } finally {
    outside = soundcloud;
    await post("/api/sc/likes", { force: true });
  }
});

test("the bar and Likes do not call a doubted playlist match owned: a length that is off, a near tie (U77)", async () => {
  // playlist L lists 112 (30 s) and 113: the file named like 112 is 100 s long, and 113's two files fit it as well
  const long = audio("Glass Lantern - Cut Longer.wav", [], 100);
  const twinA = audio("Glass Lantern - Twin Cut Alpha Reprise.wav");
  const twinB = audio("Glass Lantern - Twin Cut Alpha Interlude.wav");
  TITLE[112] = "Cut Longer";
  TITLE[113] = "Twin Cut Alpha";
  TITLE[114] = "Sure Thing";
  const sure = audio("Glass Lantern - Sure Thing.wav");
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  core.STATE.libraries = [playlistOf("libL", "L", [{ id: "112", title: "Glass Lantern - Cut Longer", dur: 30 }, { id: "113", title: "Glass Lantern - Twin Cut Alpha", dur: 30 },
                                                   { id: "114", title: "Glass Lantern - Sure Thing", dur: 30 }])];
  core.STATE.active = "libL";
  core.saveState();
  core.collDirty();
  likedIds(101, 102, 112, 113, 114);
  try {
    await post("/api/rescan");
    const view = await post("/api/library", { op: "select", id: "libL" });
    const r112 = view.tracks.find((t) => t.id === "112"), r113 = view.tracks.find((t) => t.id === "113"), r114 = view.tracks.find((t) => t.id === "114");
    assert.ok(r112?.path === long && r112.check_match === true && r112.match_why?.why === "longer", "the view asks about the longer file: " + JSON.stringify(r112));
    assert.ok(r113?.path && r113.check_match === true, "the view asks about the near tie: " + JSON.stringify(r113));
    assert.ok(r114?.path === sure && r114.check_match === false, "the view is sure of the other: " + JSON.stringify(r114));
    // the length: neither the bar nor Likes have the file, until it is confirmed or pinned
    assert.strictEqual(await playingHave(112), null, "the bar: a longer file is not owned");
    assert.strictEqual(await likesHave(112), null, "Likes: a longer file is not owned");
    // a near tie: no file until confirmed or pinned
    assert.strictEqual(await playingHave(113), null, "the bar: a near tie is not owned");
    assert.strictEqual(await likesHave(113), null, "Likes: a near tie is not owned");
    // a sure match is as before
    assert.strictEqual(await playingHave(114), sure, "the bar: a sure match is owned");
    assert.strictEqual(await likesHave(114), sure, "Likes: a sure match is owned");
    // confirmed: the playlist's row stops asking, and both give the file
    await post("/api/assign", { id: 112, confirm: long });
    const ok = (await post("/api/library", { op: "select", id: "libL" })).tracks.find((t) => t.id === "112");
    assert.ok(ok.check_match === false && ok.match_ok === true, "the view takes the confirmation: " + JSON.stringify(ok));
    assert.strictEqual(await playingHave(112), long, "the bar: confirmed gives the file");
    assert.strictEqual(await likesHave(112), long, "Likes: confirmed gives the file");
    // pinned: sure at once
    await post("/api/assign", { id: 113, file: r113.path });
    assert.strictEqual(await playingHave(113), r113.path, "the bar: a pin gives the file");
    assert.strictEqual(await likesHave(113), r113.path, "Likes: a pin gives the file");
  } finally {
    VIEW.playing = null;
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    for (const id of ["112", "113", "114"]) for (const m of ["assigned", "by_hand", "match_ok"]) delete core.STATE[m][id];
    for (const id of [112, 113, 114]) delete TITLE[id];
    for (const f of [long, twinA, twinB, sure]) fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

test("a track set to no file on its playlist has none on the bar and in Likes, until the choice is cleared (U82)", async () => {
  // playlist N lists 115; the file is named like it, so the playlist matches it and the collection would too
  const f = audio("Glass Lantern - Quiet Harbor.wav");
  TITLE[115] = "Quiet Harbor";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  core.STATE.libraries = [playlistOf("libN", "N", [{ id: "115", title: "Glass Lantern - Quiet Harbor", dur: 30 }])];
  core.STATE.active = "libN";
  core.saveState();
  core.collDirty();
  likedIds(101, 102, 115);
  try {
    await post("/api/rescan");
    let view = await post("/api/library", { op: "select", id: "libN" });
    assert.strictEqual(view.tracks.find((t) => t.id === "115")?.path, f, "the playlist has the file");
    assert.strictEqual(await playingHave(115), f, "the bar has it");
    assert.strictEqual(await likesHave(115), f, "Likes have it");
    // "No file" on the playlist
    view = await post("/api/assign", { id: 115, file: "" });
    assert.strictEqual(view.tracks.find((t) => t.id === "115")?.path, null, "the playlist shows no file");
    assert.strictEqual(core.STATE.assigned["115"], "", "the choice is stored as an empty pin");
    assert.strictEqual(await playingHave(115), null, "the bar has none");
    assert.strictEqual(await likesHave(115), null, "Likes have none");
    // back to automatic
    view = await post("/api/assign", { id: 115, file: null });
    assert.strictEqual(view.tracks.find((t) => t.id === "115")?.path, f, "the playlist has the file again");
    assert.strictEqual(await playingHave(115), f, "the bar has it again");
    assert.strictEqual(await likesHave(115), f, "Likes have it again");
    // a track no playlist lists: the same choice is honoured (a stale one left by a removed row)
    core.STATE.libraries = [];
    core.STATE.assigned["115"] = "";
    core.saveState();
    assert.strictEqual(await playingHave(115), null, "unlisted: the bar has none");
    assert.strictEqual(await likesHave(115), null, "unlisted: Likes have none");
  } finally {
    VIEW.playing = null;
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    delete TITLE[115];
    for (const m of ["assigned", "by_hand"]) delete core.STATE[m]["115"];
    fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

test("the bar and Likes agree on a recording a playlist's row already owns: another upload of it has no file (Discover and Likes)", async () => {
  // playlist S lists upload 116, and the file is named like it; upload 117 of the same recording is liked and played
  const f = audio("Glass Lantern - Night Tide.wav");
  TITLE[116] = "Night Tide";
  TITLE[117] = "Night Tide";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  core.STATE.libraries = [playlistOf("libS", "S", [{ id: "116", title: "Glass Lantern - Night Tide", dur: 30 }])];
  core.STATE.active = core.ALL_ID;   // the whole collection: no playlist is open
  core.saveState();
  core.collDirty();
  likedIds(101, 102, 116, 117);
  try {
    await post("/api/rescan");
    assert.strictEqual(await likesHave(116), f, "the listed upload has the file");
    assert.strictEqual(await playingHave(116), f, "and so on the bar");
    const likes = await likesHave(117), bar = await playingHave(117);
    assert.strictEqual(bar, likes, `one rule: the bar says ${bar}, Likes say ${likes}`);
    assert.strictEqual(likes, null, "the file is the playlist row's");
  } finally {
    VIEW.playing = null;
    outside = soundcloud;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    delete TITLE[116];
    delete TITLE[117];
    fs.unlinkSync(f);
    core.saveState();
    core.collDirty();
    await post("/api/rescan");
    await post("/api/sc/likes", { force: true });
  }
});

test("a Free DL link Discover shows is known although a saved playlist has an older link for the same track", async () => {
  const OLD = "https://drive.google.com/file/d/OLDLINK/view", NEW = "https://drive.google.com/file/d/NEWLINK/view";
  TITLE[118] = "Free Again";
  const keep = { libraries: core.STATE.libraries, active: core.STATE.active };
  const lib = playlistOf("libK", "K", [{ id: "118", title: "Glass Lantern - Free Again" }]);
  Object.assign(lib.playlist.tracks[0], { buy_url: OLD, buy_title: "Free Download" });
  core.STATE.libraries = [lib];
  core.saveState();
  EDITED[118] = { downloadable: false, purchase_url: NEW, purchase_title: "Free Download" };
  likedIds(101, 102, 118);
  try {
    await post("/api/sc/likes", { force: true });
    assert.ok(core.trackLinks(lib.playlist.tracks[0]).some((l) => l.url === OLD), "the saved link is a link");
    assert.ok(core.knownLink("118", OLD), "the saved link is known");
    const k = core.knownLink("118", NEW);
    assert.ok(k && k.id === "118" && k.link.url === NEW, "the link Discover shows is known too: " + JSON.stringify(k && k.link));
  } finally {
    outside = soundcloud;
    delete EDITED[118];
    delete TITLE[118];
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    core.saveState();
    await post("/api/sc/likes", { force: true });
  }
});

test("Find all runs in the whole collection", async () => {
  const keep = core.STATE.active;
  core.STATE.active = core.ALL_ID;
  try {
    const v = await post("/api/find-all", {});
    assert.ok(v.find_report && Array.isArray(v.find_report.errors), JSON.stringify(v.find_report));
    assert.ok(!v.find_report.errors.length, JSON.stringify(v.find_report.errors));
  } finally { core.STATE.active = keep; }
});

test("the new error codes have their text in English and Polish, sc_disabled right after last_library", () => {
  const want = {
    en: { sc_disabled: "SoundCloud is turned off in Settings", scope_files: "pick files or a folder first", scope_playlist: "this works on a playlist: pick one in the sidebar" },
    pl: { sc_disabled: "SoundCloud jest wyłączony w Ustawieniach", scope_files: "najpierw zaznacz pliki albo folder", scope_playlist: "to działa na playliście: wybierz ją w pasku bocznym" },
  };
  for (const lang of ["en", "pl"]) {
    const file = path.join(__dirname, "..", "web", "lang", lang, "err.js");
    const text = fs.readFileSync(file, "utf8");
    const s = {};
    new Function("I18N", text)({ add: (_l, _a, v) => { Object.assign(s, v); } });
    for (const [k, v] of Object.entries(want[lang])) assert.strictEqual(s[k], v, `${lang}: ${k}`);
    const keys = Object.keys(s);
    assert.strictEqual(keys[keys.indexOf("last_library") + 1], "sc_disabled", `${lang}: sc_disabled follows last_library`);
  }
});

// ---------------- Add a playlist with drop_failed: a folder is optional ----------------

test("add with drop_failed: a failed read adds neither folder nor playlist, and a folder inside a scanned one is covered", async () => {
  const keep = { libraries: core.STATE.libraries.slice(), active: core.STATE.active };
  const root = core.collection().roots[0], subfolders = root.subfolders;
  const url = (n) => "https://soundcloud.com/velourstatic/sets/" + n;
  const folder = path.join(tmp, "elsewhere"), inside = path.join(root.path, "covered");
  for (const d of [folder, inside]) fs.mkdirSync(d, { recursive: true });
  const prev = outside;
  outside = (u, init) => u.hostname === "soundcloud.com" && u.pathname.endsWith("/nope") ? null : prev(u, init);
  const counts = () => [core.STATE.libraries.length, core.collection().roots.length];
  try {
    const before = counts();
    const failed = await post("/api/library", { op: "add", url: url("nope"), dir: folder, drop_failed: true });
    assert.ok(failed.error && !failed.tracks, JSON.stringify(failed).slice(0, 300));
    assert.deepStrictEqual(counts(), before, "nothing was added");
    await refused("/api/library", { op: "add", url: url("set-new"), dir: path.join(tmp, "missing"), drop_failed: true }, "folder_not_found");
    assert.deepStrictEqual(counts(), before);

    root.subfolders = true;
    const v = await post("/api/library", { op: "add", url: url("set-new"), dir: inside, drop_failed: true });
    assert.ok(!v.error && v.tracks, JSON.stringify(v).slice(0, 300));
    assert.deepStrictEqual(counts(), [before[0] + 1, before[1]], "covered: no new folder");
    // without drop_failed the same folder is refused, as before
    await refused("/api/library", { op: "add", url: url("set-newer"), dir: inside }, "folder_inside");
    // no folder at all is fine
    const w = await post("/api/library", { op: "add", url: url("set-bare"), drop_failed: true });
    assert.ok(!w.error && w.tracks, JSON.stringify(w).slice(0, 300));
  } finally {
    outside = prev;
    if (subfolders) root.subfolders = true; else delete root.subfolders;
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    core.saveState();
  }
});

test("add with a folder that can't join the collection changes nothing: no read, and a playlist here unread stays unread", async () => {
  const keep = { libraries: core.STATE.libraries.slice(), active: core.STATE.active };
  const url = (n) => "https://soundcloud.com/velourstatic/sets/" + n;
  const folder = path.join(tmp, "in-sync");
  fs.mkdirSync(folder, { recursive: true });
  const prev = outside;
  try {
    // here already, its first read failed
    outside = (u, init) => u.hostname === "soundcloud.com" && u.pathname.endsWith("/set-unread") ? null : prev(u, init);
    const failed = await post("/api/library", { op: "add", url: url("set-unread") });
    assert.ok(failed.library, JSON.stringify(failed).slice(0, 300));
    outside = prev;
    // what src/sync.ts refuses while sync is on: a folder in or around the sync folder
    core.setRootGuard((d) => { if (d === folder) throw Object.assign(new Error("in the sync folder"), { code: "root_in_sync_folder" }); });
    core.STATE.active = keep.active;
    const state = () => JSON.stringify([core.STATE.libraries, core.STATE.active, core.collection().roots]);
    const before = state();
    HOSTS.length = 0;
    for (const name of ["set-guarded", "set-unread"]) {
      await refused("/api/library", { op: "add", url: url(name), dir: folder, drop_failed: true }, "root_in_sync_folder");
      assert.strictEqual(state(), before, name);
    }
    assert.deepStrictEqual(HOSTS, [], "refused before anything is read");
  } finally {
    outside = prev;
    core.setRootGuard(null);
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    core.saveState();
  }
});

test("later: folders, settings and the player are saved at once, and the rescan behind has the new folder", async () => {
  const keep = { libraries: core.STATE.libraries.slice(), active: core.STATE.active };
  const folder = path.join(tmp, "later");
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "Glass Lantern - Held Scan.wav");
  fs.copyFileSync(audioFile(), file);
  // a playlist read that waits holds the file queue, as a long read of the folders does
  HOSTS.length = 0;
  const h = hold("soundcloud.com");
  try {
    const held = post("/api/library", { op: "add", url: "https://soundcloud.com/velourstatic/sets/set-held", drop_failed: true });
    await h.until();
    let read = false;
    const rescan = post("/api/collection", { op: "rescan" }).then((v) => { read = true; return v; });
    const saved = await post("/api/collection", { op: "add_root", dir: folder, subfolders: false, later: true });
    assert.ok(saved.ok && !saved.tracks, JSON.stringify(saved).slice(0, 300));
    const root = saved.roots.find((r) => r.path === folder);
    assert.ok(root && root.subfolders === false);
    const on = await post("/api/collection", { op: "subfolders", id: root.id, on: true, later: true });
    assert.strictEqual(on.roots.find((r) => r.id === root.id).subfolders, true);
    assert.deepStrictEqual(await post("/api/settings", { auto_move: false, later: true }), { ok: true });
    assert.deepStrictEqual(await post("/api/device", { device: core.STATE.device, later: true }), { ok: true });
    await refused("/api/collection", { op: "add_root", dir: path.join(tmp, "not there"), later: true }, "folder_not_found");
    await refused("/api/collection", { op: "rescan", later: true }, "bad_request");
    assert.strictEqual(read, false, "all of that answered before the queue moved");
    h.release();
    await held;
    const view = await rescan;
    assert.ok(view.collection.roots.some((r) => r.path === folder));
    assert.ok(core.lastScan().some((f) => f.path === file), "the new folder's file is read");
  } finally {
    h.release();
    await post("/api/collection", { op: "remove_root", dir: folder });
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    core.saveState();
  }
});

// ---------------- subfolders off, and one playlist's Clean up ----------------

test("subfolders off says how many tracks lost their file, and on again brings them back with their pins", async () => {
  const keep = { libraries: core.STATE.libraries.slice(), active: core.STATE.active };
  const folder = path.join(tmp, "nested"), deep = path.join(folder, "deep");
  fs.mkdirSync(deep, { recursive: true });
  const names = ["Harbour Glass", "Violet Ledger", "Northern Tide", "Copper Atlas"];
  const source = audioFile();
  // two files found by their names, two pinned by hand
  const files = names.map((n, i) => path.join(deep, i < 2 ? `Glass Lantern - ${n}.wav` : `take ${i}.wav`));
  for (const f of files) fs.copyFileSync(source, f);
  const tracks = names.map((n, i) => ({ id: String(9001 + i), title: `Glass Lantern - ${n}`, user: "Glass Lantern", pub_artist: "Glass Lantern",
    dur: 30000, url: songUrl(9001 + i), art: "", added: 0 }));
  const url = "https://soundcloud.com/velourstatic/sets/nested";
  try {
    core.STATE.libraries = [{ id: "libN9", uid: "e1e1e1e1e1e10001", dir: "", url, playlist: { title: "Nested", url, tracks }, seen_mark: 1000, acq_init: true }];
    core.STATE.active = "libN9";
    for (const i of [2, 3]) core.STATE.assigned[tracks[i].id] = files[i];
    let v = await post("/api/collection", { op: "add_root", dir: folder, subfolders: true });
    const have = (view) => view.tracks.filter((t) => t.file && t.file.startsWith(deep)).length;
    assert.strictEqual(have(v), 4, JSON.stringify(v.tracks).slice(0, 400));
    const root = v.collection.roots.find((r) => r.path === folder);
    v = await post("/api/collection", { op: "subfolders", id: root.id, on: false });
    assert.strictEqual(v.subfolders_report.lost_count, 4);
    assert.strictEqual(have(v), 0);
    v = await post("/api/collection", { op: "subfolders", id: root.id, on: true });
    assert.ok(!v.subfolders_report, "only the switch off reports");
    assert.strictEqual(have(v), 4);
    assert.deepStrictEqual([2, 3].map((i) => core.STATE.assigned[tracks[i].id]), [files[2], files[3]], "the pins are kept");
  } finally {
    await post("/api/collection", { op: "remove_root", dir: folder });
    for (const t of tracks) delete core.STATE.assigned[t.id];
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    core.saveState();
  }
});

test("Clean up of one playlist leaves another's backups", async () => {
  const keep = { libraries: core.STATE.libraries.slice(), active: core.STATE.active };
  const mk = (id) => {
    const url = "https://soundcloud.com/velourstatic/sets/" + id;
    return { id, uid: id.padEnd(16, "0"), dir: "", url, playlist: { title: id, url, tracks: [] } };
  };
  const backup = (id) => path.join(DATA, "originals", id, "@r1", "old.wav");
  try {
    core.STATE.libraries = [mk("cleanone"), mk("cleantwo")];
    core.STATE.active = "cleanone";
    for (const id of ["cleanone", "cleantwo"]) {
      fs.mkdirSync(path.dirname(backup(id)), { recursive: true });
      fs.writeFileSync(backup(id), "synthetic");
    }
    await post("/api/clean-backups", {});
    assert.ok(!fs.existsSync(backup("cleanone")), "the open playlist's copies are gone");
    assert.ok(fs.existsSync(backup("cleantwo")), "the other's stay");
  } finally {
    fs.rmSync(path.join(DATA, "originals", "cleantwo"), { recursive: true, force: true });
    core.STATE.libraries = keep.libraries;
    core.STATE.active = keep.active;
    core.saveState();
  }
});

// ---------------- run ----------------

(async () => {
  const server = await startServer({ dataDir: DATA, port: 0, sc: fakeSc });
  base = `http://127.0.0.1:${server.address().port}`;
  for (const { name, fn } of pending) {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  }
  server.close();
  core.shutdown();
  if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
