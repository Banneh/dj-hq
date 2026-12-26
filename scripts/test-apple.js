/* Offline checks of the Apple Music source (src/sources/apple.ts): the links it takes, what it reads off a playlist's
 * page, what it refuses, and what the source layer does with it. Pages are built here in the shape music.apple.com
 * sends (invented ids, titles and artists) and served through `setFetch`; the global fetch throws.
 *
 *   npm run test:apple
 *
 * Temp folders and made-up tracks only. */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

let netCalls = 0;
globalThis.fetch = async () => { netCalls++; throw new Error("the network must not be touched"); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-apple-"));
process.env.DJHQ_RB_DB = path.join(tmp, "no-rekordbox", "master.db");
const core = require("../dist/core");
const config = require("../dist/config");
const ap = require("../dist/sources/apple");
const sources = require("../dist/sources");
const { isTrackId } = require("../dist/trackid");
core.init(tmp, false);

let failed = 0, passed = 0;
const pending = [];
const test = (name, fn) => pending.push(async () => {
  try { await fn(); passed++; console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  finally { ap.setFetch(null); ap.setTimeoutMs(null); }
});
const code = async (f) => { try { await f(); } catch (e) { return e.code || e.body?.error || e.message; } return null; };

const ID = "pl.u-MadeUp0001", URL_ = "https://music.apple.com/pl/playlist/" + ID;
const song = (n, title, artist, ms = 200000, extra = {}) => ({ title, artistName: artist, duration: ms, contentDescriptor: { kind: "song", identifiers: { storeAdamID: String(n) } },
  artwork: { dictionary: { url: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/aa/" + n + ".jpg/{w}x{h}bb.{f}" } }, subtitleLinks: [{ title: artist }], ...extra });
function html(rows, { id = ID, title = "\u200eMade-up night", count = rows.length, data } = {}) {
  const sections = [{ itemKind: "containerDetailHeaderLockup", items: [{ title, trackCount: count, contentDescriptor: { kind: "playlist", identifiers: { storeAdamID: id } } }] },
    { itemKind: "trackLockup", items: rows }, { itemKind: "spacer", items: [{}] }];
  return `<!DOCTYPE html><html><script id="x">1</script><script type="application/json" id="serialized-server-data">${data ?? JSON.stringify({ data: [{ data: { sections } }] })}</script></html>`;
}
const asked = [];
const serve = (body, status = 200) => ap.setFetch(async (url, init) => { asked.push({ url, init }); return new Response(body, { status }); });
const ROWS = () => [song(11, "Glasshouse (Extended Mix)", "Mira Vale", 372400),
  song(12, "Paper Moon", "Kora Lind, Nox Arden & Sela", 188000, { subtitleLinks: [{ title: "Kora Lind" }, { title: "Nox Arden" }, { title: "Sela" }] }), song(13, "Blue Hour", "Salt & Stone")];
const lib = () => core.STATE.libraries.find((l) => l.source === "apple");

test("a playlist link in every spelling is one playlist; the shop of the link is kept", () => {
  for (const [l, url] of [[URL_, URL_], [URL_ + "/", URL_], ["https://music.apple.com/pl/playlist/made-up-night/" + ID + "?l=en-GB", URL_],
    ["http://geo.music.apple.com/us/playlist/x/" + ID, URL_.replace("/pl/", "/us/")], ["https://embed.music.apple.com/de/playlist/" + ID, URL_.replace("/pl/", "/de/")],
    ["https://music.apple.com/playlist/" + ID, URL_.replace("/pl/", "/us/")]])
    assert.deepStrictEqual(ap.apple.recognise(l), { key: "apple:" + ID, url }, l);
});

test("an album, an artist, a song or a private library playlist is refused with its own error; other sites are no links of it", async () => {
  for (const p of ["us/album/x/1", "album/x/1?i=2", "us/artist/x/1", "us/song/x/1", "us/library/playlist/p.abc", "library/playlist/p.abc"])
    assert.strictEqual(await code(() => ap.apple.recognise("https://music.apple.com/" + p)), "ap_list_unsupported", p);
  for (const l of ["https://music.apple.com.evil.test/us/playlist/" + ID, "https://u:p@music.apple.com/us/playlist/" + ID, "https://music.apple.com:8443/us/playlist/" + ID,
    "ftp://music.apple.com/us/playlist/" + ID, "https://apple.com/us/playlist/" + ID, "https://music.apple.com/us/playlist/x/p.abc", "https://music.apple.com/us/browse", ""])
    assert.strictEqual(ap.apple.recognise(l), null, l);
});

test("only a canonical song or playlist link may go into a handler; ids are digits", () => {
  assert.ok(ap.apple.linkOk("https://music.apple.com/pl/song/11") && ap.apple.linkOk(URL_));
  for (const l of ["https://music.apple.com/pl/song/11'+alert(1)+'", "javascript:alert(1)", "https://evil.test/pl/song/11", "https://music.apple.com/pl/album/x/11"]) assert.strictEqual(ap.apple.linkOk(l), false, l);
  assert.deepStrictEqual(["apple:11", "apple:x", "apple:"].map(isTrackId), [true, false, false]);
});

test("a page gives its rows in order: title, artists, length, link and cover", async () => {
  serve(html(ROWS()));
  asked.length = 0;
  const r = await ap.apple.read(URL_, null);
  assert.deepStrictEqual(asked.map((a) => a.url), [URL_]);
  assert.strictEqual(asked[0].init.headers["User-Agent"], "DJ-HQ (https://github.com/Banneh/dj-hq)");
  assert.deepStrictEqual([r.playlist.title, r.playlist.url, r.unreadable, r.playlist.cut, r.ids], ["Made-up night", URL_, 0, undefined, ["apple:11", "apple:12", "apple:13"]]);
  assert.deepStrictEqual(r.playlist.tracks[0], { id: "apple:11", title: "Glasshouse (Extended Mix)", user: "Mira Vale", pub_artist: "Mira Vale", dur: 372, dur_ms: 372400,
    url: "https://music.apple.com/pl/song/11", art: "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/aa/11.jpg/400x400bb.jpg", added: 0 });
  assert.deepStrictEqual(r.playlist.tracks.slice(1).map((t) => [t.user, t.pub_artist]), [["Kora Lind", "Kora Lind, Nox Arden, Sela"], ["Salt & Stone", "Salt & Stone"]]);
});

test("a cover from anywhere else is left out", async () => {
  serve(html([song(1, "A", "B", 1000, { artwork: { dictionary: { url: "https://evil.test/x/{w}x{h}bb.{f}" } } }), song(2, "C", "D", 1000, { artwork: null })]));
  assert.deepStrictEqual((await ap.apple.read(URL_, null)).playlist.tracks.map((t) => t.art), ["", ""]);
});

test("a music video and a nameless entry count as unreadable; a song listed twice is one row", async () => {
  const video = song(20, "Film", "Mira Vale"); video.contentDescriptor.kind = "musicVideo";
  serve(html([...ROWS(), video, song(21, "", "X"), song(11, "Glasshouse (Extended Mix)", "Mira Vale")]));
  const r = await ap.apple.read(URL_, null);
  assert.deepStrictEqual([r.playlist.tracks.length, r.unreadable], [3, 2]);
});

test("a page that lists its most is marked cut, one below it is not", async () => {
  const many = (n) => Array.from({ length: n }, (_, i) => song(1000 + i, "Number " + i, "Mira Vale"));
  serve(html(many(300)));
  assert.strictEqual((await ap.apple.read(URL_, null)).playlist.cut, 300);
  serve(html(many(299)));
  assert.strictEqual((await ap.apple.read(URL_, null)).playlist.cut, undefined);
});

test("what is no whole page of this playlist fails, with the reason in the code", async () => {
  const read = (prev = null) => code(() => ap.apple.read(URL_, prev));
  for (const [what, page] of [["fewer rows than counted", html(ROWS(), { count: 4 })], ["no count", html(ROWS(), { count: null })], ["another playlist", html(ROWS(), { id: "pl.other" })],
    ["no title", html(ROWS(), { title: "" })], ["no data", "<html></html>"], ["broken data", html([], { data: "{" })], ["no sections", html([], { data: "{\"data\":[]}" })],
    ["no row readable", html([song(1, "", "")])]]) { serve(page); assert.strictEqual(await read(), "ap_unreadable", what); }
  for (const [status, want] of [[404, "ap_not_found"], [410, "ap_not_found"], [429, "ap_offline"], [503, "ap_offline"], [403, "ap_unreadable"]]) { serve("x", status); assert.strictEqual(await read(), want, String(status)); }
  ap.setFetch(async () => { throw new TypeError("fetch failed"); });
  assert.strictEqual(await read(), "ap_offline");
  ap.setTimeoutMs(30);
  ap.setFetch((_u, init) => new Promise((_ok, no) => { const live = setTimeout(() => {}, 5000); init.signal.addEventListener("abort", () => { clearTimeout(live); no(new Error("aborted")); }); }));
  assert.strictEqual(await read(), "ap_offline", "a request that hangs ends at its deadline");
});

test("an empty playlist is read as empty, but never over one that has tracks here", async () => {
  serve(html([]));
  assert.deepStrictEqual((await ap.apple.read(URL_, null)).playlist.tracks, []);
  assert.strictEqual(await code(() => ap.apple.read(URL_, { title: "x", url: URL_, tracks: [{ id: "apple:11" }] })), "ap_unreadable");
});

test("a playlist is added, named by artist and title, refreshed, and stays on this computer", async () => {
  serve(html(ROWS()));
  const view = await core.libraryOp({ op: "add", url: "https://music.apple.com/pl/playlist/made-up-night/" + ID });
  assert.deepStrictEqual([lib().url, view.libraries.map((l) => [l.source, l.cut])], [URL_, [["apple", undefined]]]);
  assert.deepStrictEqual(view.tracks.map((t) => [t.id, t.artist, t.title]), [["apple:11", "Mira Vale", "Glasshouse (Extended Mix)"], ["apple:12", "Kora Lind, Nox Arden, Sela", "Paper Moon"], ["apple:13", "Salt & Stone", "Blue Hour"]]);
  assert.strictEqual((await core.libraryOp({ op: "add", url: URL_.replace("/pl/", "/us/") })).library_known, true, "from another country: the same playlist");
  assert.strictEqual(core.STATE.libraries.length, 1);
  assert.ok(!/apple/i.test(JSON.stringify(config.buildExport ? config.buildExport({}) : {})), "not in a configuration file");
  // the slow half runs ahead of the file queue, the merge keeps first-seen times and drops what left
  serve(html([ROWS()[0], ROWS()[2], song(14, "Salt Lines", "Lio Brandt")]));
  const ahead = core.refreshAhead();
  await core.refresh({ ...ahead, listed: await ahead.list() });
  assert.deepStrictEqual(lib().playlist.tracks.map((t) => [t.id, t.added > 0]), [["apple:11", false], ["apple:13", false], ["apple:14", true]]);
  // a failed read leaves everything as it was
  const was = JSON.stringify(lib());
  serve("busy", 503);
  assert.strictEqual(await code(() => core.refreshAhead().list()), "ap_offline");
  assert.strictEqual(JSON.stringify(lib()), was);
  assert.strictEqual(await code(() => core.libraryOp({ op: "set_url", url: "https://soundcloud.com/a/sets/b" })), "link_other_source");
});

test("the mark of a cut playlist is in the view and survives a restart", async () => {
  serve(html(Array.from({ length: 300 }, (_, i) => song(5000 + i, "Number " + i, "Mira Vale"))));
  const ahead = core.refreshAhead();
  assert.strictEqual((await core.refresh({ ...ahead, listed: await ahead.list() })).libraries[0].cut, 300);
  core.saveState(); core.shutdown(); core.init(tmp, false);
  assert.deepStrictEqual([lib().playlist.cut, lib().playlist.tracks.length, sources.sourceOf(lib()).id], [300, 303, "apple"], "the three rows from before it grew stay too");
});

// ---------------- what a read must not lose: files chosen by hand ----------------

const refresh = async (rows) => { serve(html(rows)); const a = core.refreshAhead(); await core.refresh({ ...a, listed: await a.list() }); };
const reopen = () => { core.saveState(); core.shutdown(); core.init(tmp, false); };
const many = (from, n) => Array.from({ length: n }, (_, i) => song(from + i, "Number " + (from + i), "Mira Vale"));
const ids = () => lib().playlist.tracks.map((t) => t.id);
const pinned = (id) => [core.STATE.assigned[id], core.STATE.by_hand[id]];
async function pin(id) {
  const file = path.join(tmp, "music", id.replace(":", "-") + ".wav");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(64));
  if (!core.STATE.collection.roots.length) await core.collectionOp({ op: "add_root", dir: path.dirname(file) });
  core.STATE.assigned[id] = file;
  core.STATE.by_hand = { ...(core.STATE.by_hand || {}), [id]: true };
  await core.buildView();
  assert.deepStrictEqual(pinned(id), [file, true], "the pin is stored");
  return file;
}

test("songs added on top of a playlist at the limit push none out here: their rows and chosen files stay", async () => {
  await refresh(many(5000, 1));   // a whole read: nothing of the tests before is left
  await refresh(many(5000, 300));
  const file = await pin("apple:5299");
  await refresh([...many(7000, 5), ...many(5000, 295)]);
  reopen();
  await core.buildView();
  assert.deepStrictEqual(pinned("apple:5299"), [file, true]);
  assert.deepStrictEqual([ids().length, ids()[0], ids()[299], ids().slice(300)], [305, "apple:7000", "apple:5294", [5295, 5296, 5297, 5298, 5299].map((n) => "apple:" + n)]);
  // the same page again adds nothing twice
  await refresh([...many(7000, 5), ...many(5000, 295)]);
  assert.strictEqual(ids().length, 305);
});

test("a known song that lost its name on the page keeps its row, its place and its chosen file", async () => {
  await refresh(many(5000, 20));
  const file = await pin("apple:5003"), was = lib().playlist.tracks[3];
  const rows = many(5000, 20);
  rows[3].title = "";
  await refresh(rows);
  reopen();
  await core.buildView();
  assert.deepStrictEqual([ids().length, lib().playlist.tracks[3], pinned("apple:5003")], [20, was, [file, true]]);
});

test("a link to another long playlist carries none of the old rows over", async () => {
  await refresh(many(5000, 1));
  await refresh(many(5000, 300));
  serve(html(many(9000, 300), { id: "pl.u-Other001" }));
  const other = "https://music.apple.com/pl/playlist/pl.u-Other001";
  assert.strictEqual((await core.libraryOp({ op: "set_url", url: other })).confirm.same, 0, "asked first");
  await core.libraryOp({ op: "set_url", url: other, confirm: true });
  assert.deepStrictEqual([ids().length, ids()[0]], [300, "apple:9000"]);
  serve(html(many(5000, 300)));
  await core.libraryOp({ op: "set_url", url: URL_, confirm: true });
});

test("a whole read below the limit is the playlist: what it doesn't list goes", async () => {
  await refresh(many(5000, 300));
  await refresh(many(5010, 200));
  assert.deepStrictEqual([ids().length, ids()[0], lib().playlist.cut], [200, "apple:5010", undefined]);
});

(async () => {
  for (const run of pending) await run();
  assert.strictEqual(netCalls, 0, "the global fetch was never called");
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
