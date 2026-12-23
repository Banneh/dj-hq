/* Offline checks of the YouTube source (src/sources/youtube.ts) and of what the source layer does with it:
 * which links it recognises, how a playlist with continuations, repeats and unplayable items is read, how its
 * titles are cleaned, and that a radio edit is matched with the longer file of the same name. The client of
 * YouTube is a stand-in built from scripts/fixtures/youtube/*.json (invented data); the global fetch throws,
 * so nothing here can reach the network.
 *
 *   npm run test:sources
 *
 * Temp folders and made-up tracks only. */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

let netCalls = 0;
const realFetch = globalThis.fetch;   // only for a server on this computer (127.0.0.1), see the timeout check
globalThis.fetch = async () => { netCalls++; throw new Error("the network must not be touched"); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-sources-"));
process.env.DJHQ_RB_DB = path.join(tmp, "no-rekordbox", "master.db");
const core = require("../dist/core");
const yt = require("../dist/sources/youtube");
const sources = require("../dist/sources");
core.init(tmp, false);

let failed = 0, passed = 0;
const pending = [];
const test = (name, fn) => pending.push(async () => {
  try { await fn(); passed++; console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
});
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "youtube", name + ".json"), "utf8"));

/** a client that serves a fixture's pages in order, as youtubei.js does with its continuations */
function clientOf(fx, seen = []) {
  return async () => ({
    async getPlaylist(id) {
      seen.push(id);
      const page = (n) => ({
        info: { title: fx.title },
        items: fx.pages[n].items.map((i) => ({ id: i.id, title: { text: i.title }, author: { name: i.author }, duration: { seconds: i.seconds }, is_playable: i.is_playable })),
        has_continuation: !!fx.pages[n].has_continuation,
        getContinuation: async () => page(n + 1),
      });
      return page(0);
    },
  });
}
const failing = (message) => async () => ({ getPlaylist: async () => { throw new Error(message); } });
const code = async (p) => { try { await p; } catch (e) { return e.code || e.body?.error || e.message; } return null; };

// ---------------- the links ----------------

test("a playlist link is recognised in every spelling of the host", () => {
  const key = "youtube:PLabc_123-x";
  const url = "https://www.youtube.com/playlist?list=PLabc_123-x";
  for (const l of [
    "https://www.youtube.com/playlist?list=PLabc_123-x",
    "https://youtube.com/playlist?list=PLabc_123-x",
    "http://www.youtube.com/playlist?list=PLabc_123-x&si=zz",
    "https://m.youtube.com/playlist?list=PLabc_123-x",
    "https://music.youtube.com/playlist?list=PLabc_123-x",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc_123-x&index=3",
    "https://www.youtube.com/watch/?list=PLabc_123-x&v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ?list=PLabc_123-x",
    "  https://WWW.YOUTUBE.COM/playlist?list=PLabc_123-x  ",
  ]) assert.deepStrictEqual([l, yt.youtube.recognise(l)?.key, yt.youtube.recognise(l)?.url], [l, key, url]);
});

test("links that are not a YouTube playlist are not recognised", () => {
  for (const l of [
    "javascript:alert(1)",
    "https://youtube.com.evil.test/playlist?list=PLx",
    "https://evil.test/?u=https://www.youtube.com/playlist?list=PLx",
    "https://user@evil.test/playlist?list=PLx",
    "https://user:pw@www.youtube.com/playlist?list=PLx",
    "https://www.youtube.com:8443/playlist?list=PLx",
    "ftp://www.youtube.com/playlist?list=PLx",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/playlist",
    "https://www.youtube.com/playlist?list=" + "x".repeat(65),
    "https://www.youtube.com/playlist?list=a",
    "https://www.youtube.com/playlist?list=PL%20x",
    "https://soundcloud.com/you/sets/mix",
    "not a link", "",
  ]) assert.strictEqual(yt.youtube.recognise(l), null, l);
  assert.strictEqual(yt.youtube.recognise("https://www.youtube.com/playlist?list=" + "x".repeat(64))?.key, "youtube:" + "x".repeat(64));
});

test("a playlist YouTube makes for one person is refused with its own error", () => {
  for (const list of ["RDdQw4w9WgXcQ", "RDCLAK5uy_abc", "LL", "LM", "WL"])
    assert.throws(() => yt.youtube.recognise("https://www.youtube.com/playlist?list=" + list), (e) => e.code === "yt_list_unsupported" || e.body?.error === "yt_list_unsupported", list);
});

test("the source layer: every link goes to one source, SoundCloud's stay SoundCloud's", () => {
  const other = sources.recogniseOther("https://youtu.be/dQw4w9WgXcQ?list=PLabc");
  assert.deepStrictEqual([other.source.id, other.key, other.url], ["youtube", "youtube:PLabc", "https://www.youtube.com/playlist?list=PLabc"]);
  assert.strictEqual(sources.recogniseOther("https://soundcloud.com/you/sets/mix"), null);
  assert.strictEqual(yt.isYoutubeLink("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), true);
  assert.strictEqual(yt.isYoutubeLink("https://youtube.com.evil.test/x"), false);
  assert.strictEqual(core.playlistKey("https://m.youtube.com/playlist?list=PLabc"), "youtube:PLabc");
});

test("only a watch link or a canonical playlist link may go into a handler", () => {
  assert.strictEqual(yt.youtube.linkOk("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), true);
  assert.strictEqual(yt.youtube.linkOk("https://www.youtube.com/playlist?list=PLabc"), true);
  for (const l of ["javascript:alert(1)", "https://www.youtube.com/watch?v=short", "https://www.youtube.com/watch?v=dQw4w9WgXcQ'+alert(1)+'", "https://youtu.be/dQw4w9WgXcQ", "https://evil.test/watch?v=dQw4w9WgXcQ"])
    assert.strictEqual(yt.youtube.linkOk(l), false, l);
});

// ---------------- reading ----------------

const LINK = "https://www.youtube.com/playlist?list=PLmadeup1";

test("a playlist is read through its continuations, one row per video, unplayable ones counted", async () => {
  const seen = [];
  yt.setClientFactory(clientOf(fixture("playlist-basic"), seen));
  const r = await yt.youtube.read(LINK, null);
  assert.deepStrictEqual(seen, ["PLmadeup1"]);
  assert.deepStrictEqual(r.playlist.tracks.map((t) => t.id), ["youtube:aaaaaaaaaa1", "youtube:aaaaaaaaaa2", "youtube:aaaaaaaaaa4"]);
  assert.deepStrictEqual([r.playlist.title, r.playlist.url, r.unreadable], ["Made-up warm up", LINK, 2]);   // the hidden video and the "show more" card
  assert.deepStrictEqual(r.ids, ["youtube:aaaaaaaaaa1", "youtube:aaaaaaaaaa2", "youtube:aaaaaaaaaa3", "youtube:aaaaaaaaaa4"]);
  const [a, b, c] = r.playlist.tracks;
  assert.deepStrictEqual([a.dur, a.user, a.pub_artist, a.url, a.added], [215, "Mira Vale Music", null, "https://www.youtube.com/watch?v=aaaaaaaaaa1", 0]);
  assert.deepStrictEqual([b.user, b.pub_artist], ["Kora Lind", "Kora Lind"]);   // a Topic channel is the artist
  assert.strictEqual(c.user, "Nox Arden");   // no VEVO
  assert.ok(a.art.startsWith("https://i.ytimg.com/vi/aaaaaaaaaa1/"));
});

test("a second read keeps first-seen times and a row whose video turned unplayable", async () => {
  yt.setClientFactory(clientOf(fixture("playlist-basic")));
  const first = await yt.youtube.read(LINK, null);
  const prev = { ...first.playlist, tracks: first.playlist.tracks.map((t) => ({ ...t, added: 1000 })) };
  prev.tracks.push({ ...prev.tracks[0], id: "youtube:aaaaaaaaaa3", title: "Hidden Track", added: 500 });
  const again = await yt.youtube.read(LINK, prev);
  assert.deepStrictEqual(again.playlist.tracks.map((t) => [t.id, t.added]), [["youtube:aaaaaaaaaa1", 1000], ["youtube:aaaaaaaaaa2", 1000], ["youtube:aaaaaaaaaa3", 500], ["youtube:aaaaaaaaaa4", 1000]]);
  assert.strictEqual(again.unreadable, 2);
  const added = (await yt.youtube.read(LINK, { ...prev, tracks: prev.tracks.slice(0, 1) })).playlist.tracks.find((t) => t.id === "youtube:aaaaaaaaaa4");
  assert.ok(added.added > 0, "a track new to a known playlist is stamped with now");
});

test("the errors say what went wrong: offline, not shown, unreadable, and an empty answer", async () => {
  const netError = Object.assign(new Error("getaddrinfo ENOTFOUND"), { cause: { code: "ENOTFOUND" } });
  yt.setClientFactory(async (fetch) => ({ getPlaylist: async () => { await fetch("https://www.youtube.com/x").catch(() => {}); throw new Error("Failed to fetch"); } }));
  yt.setFetch(async () => { throw netError; });
  assert.strictEqual(await code(yt.youtube.read(LINK, null)), "yt_offline");
  yt.setFetch(null);
  yt.setClientFactory(failing("The playlist does not exist."));
  assert.strictEqual(await code(yt.youtube.read(LINK, null)), "yt_not_found");
  yt.setClientFactory(failing("Unexpected token <"));
  assert.strictEqual(await code(yt.youtube.read(LINK, null)), "yt_unreadable");
  yt.setClientFactory(clientOf(fixture("playlist-empty")));
  assert.strictEqual(await code(yt.youtube.read(LINK, null)), "yt_not_found");
  assert.strictEqual(await code(yt.youtube.read("https://soundcloud.com/a/sets/b", null)), "url_not_full");
});

/** a playlist page in the shape YouTube answers with, made of the nodes the pinned parser knows: a classic video row,
 *  video lockups (the newer node, with `contentId` and no `videoId`), a lockup of a playlist and a short */
const lockup = (id, title, channel, duration, type = "VIDEO") => ({ lockupViewModel: { contentId: id, contentType: "LOCKUP_CONTENT_TYPE_" + type,
  contentImage: { thumbnailViewModel: { image: { sources: [{ url: "https://i.ytimg.com/x.jpg", width: 10, height: 10 }] },
    overlays: duration ? [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: duration } }] } }] : [] } },
  metadata: { lockupMetadataViewModel: { title: { content: title }, metadata: { contentMetadataViewModel: { metadataRows: [
    { metadataParts: [{ text: { content: channel } }] }, { metadataParts: [{ text: { content: "1M views" } }] }] } } } } } });
const classic = (id, title, channel, seconds) => ({ playlistVideoRenderer: { videoId: id, title: { runs: [{ text: title }], accessibility: { accessibilityData: { label: title } } },
  shortBylineText: { runs: [{ text: channel }] }, lengthSeconds: String(seconds), lengthText: { simpleText: "3:00" }, isPlayable: true, index: { simpleText: "1" } } });
const playlistPage = (contents) => ({
  contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [
    { playlistVideoListRenderer: { playlistId: "PLreal", contents } }] } }] } } } }] } },
  metadata: { playlistMetadataRenderer: { title: "Made-up parser list" } } });

test("the pinned parser's own nodes are read: classic rows and video lockups; a lockup of a playlist is no track", async () => {
  const body = playlistPage([
    classic("dddddddddd1", "Classic - Row", "Classic Channel", 190),
    lockup("dddddddddd2", "Mira Vale - Glasshouse", "Mira Vale Music", "3:35"),
    lockup("dddddddddd3", "Paper Moon", "Kora Lind - Topic", "1:02:03"),
    lockup("PLnotavideo1234567890123456789012", "Another playlist", "Somebody", "", "PLAYLIST"),
  ]);
  yt.setClientFactory(null);   // the real client
  yt.setFetch(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
  try {
    const r = await yt.youtube.read("https://www.youtube.com/playlist?list=PLreal", null);
    // in the page's own order, though the parser lists its node kinds one after the other (classic rows, then lockups)
    assert.deepStrictEqual(r.playlist.tracks.map((t) => [t.id, t.title, t.user, t.dur]), [
      ["youtube:dddddddddd1", "Classic - Row", "Classic Channel", 190],
      ["youtube:dddddddddd2", "Mira Vale - Glasshouse", "Mira Vale Music", 215],
      ["youtube:dddddddddd3", "Paper Moon", "Kora Lind", 3723]]);
    assert.strictEqual(r.playlist.tracks.find((t) => t.id === "youtube:dddddddddd3").pub_artist, "Kora Lind");
    assert.strictEqual(r.playlist.tracks.length, 3);
  } finally { yt.setFetch(null); }
});

test("a refresh keeps the rows and the file a video lockup stands for", async () => {
  const body = playlistPage([lockup("dddddddddd2", "Mira Vale - Glasshouse", "Mira Vale Music", "3:35")]);
  yt.setClientFactory(null);
  yt.setFetch(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
  try {
    const first = await yt.youtube.read("https://www.youtube.com/playlist?list=PLreal", null);
    const prev = { ...first.playlist, tracks: first.playlist.tracks.map((t) => ({ ...t, added: 77 })) };
    const again = await yt.youtube.read("https://www.youtube.com/playlist?list=PLreal", prev);
    assert.deepStrictEqual([again.playlist.tracks.map((t) => [t.id, t.added]), again.unreadable], [[["youtube:dddddddddd2", 77]], 0]);
  } finally { yt.setFetch(null); }
});

test("a page that mixes node kinds keeps the playlist's order and a repeated video its first place", async () => {
  const body = playlistPage([
    lockup("eeeeeeeeee1", "First - Lockup", "Chan A", "3:00"),
    classic("eeeeeeeeee2", "Second - Classic", "Chan B", 200),
    lockup("eeeeeeeeee3", "Third - Lockup", "Chan C", "4:00"),
    classic("eeeeeeeeee1", "First - Again Classic", "Chan Z", 999),   // the same video later: the first row stays
    lockup("eeeeeeeeee2", "Second - Again Lockup", "Chan Z", "9:00"),
  ]);
  yt.setClientFactory(null);
  yt.setFetch(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
  try {
    const r = await yt.youtube.read("https://www.youtube.com/playlist?list=PLreal", null);
    assert.deepStrictEqual(r.playlist.tracks.map((t) => [t.id, t.title, t.dur]), [
      ["youtube:eeeeeeeeee1", "First - Lockup", 180],
      ["youtube:eeeeeeeeee2", "Second - Classic", 200],
      ["youtube:eeeeeeeeee3", "Third - Lockup", 240]]);
  } finally { yt.setFetch(null); }
});

test("a connection that stalls after the headers ends at the deadline as offline", async () => {
  const http = require("http");
  const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.write('{"contents":'); /* and never ends */ });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  yt.setClientFactory(null);
  yt.setFetch((input, init) => realFetch(`http://127.0.0.1:${port}/`, init));   // only this computer is reached
  yt.setTimeoutMs(150);
  const t0 = Date.now();
  try {
    assert.strictEqual(await code(yt.youtube.read("https://www.youtube.com/playlist?list=PLstall", null)), "yt_offline");
    assert.ok(Date.now() - t0 < 3000, "ended in " + (Date.now() - t0) + " ms");
  } finally { yt.setTimeoutMs(null); yt.setFetch(null); server.closeAllConnections?.(); server.close(); }
});

// ---------------- titles ----------------

test("a YouTube title loses the marks of the upload, a SoundCloud one is not touched", () => {
  assert.strictEqual(yt.ytTitle("Mira Vale - Glasshouse (Official Video)"), "Mira Vale - Glasshouse");
  assert.strictEqual(yt.ytTitle("Blue Hour [Lyrics]"), "Blue Hour");
  assert.strictEqual(yt.ytTitle("Blue Hour (Official Music Video) "), "Blue Hour");
  assert.strictEqual(yt.ytTitle("Blue Hour | Official Audio"), "Blue Hour");
  assert.strictEqual(yt.ytTitle("Glasshouse (Extended Mix)"), "Glasshouse (Extended Mix)");   // a mix name is a part of the title
  assert.deepStrictEqual(yt.ytChannel("Kora Lind - Topic"), { user: "Kora Lind", topic: true });
  assert.deepStrictEqual(yt.ytChannel("Nox ArdenVEVO"), { user: "Nox Arden", topic: false });
});

test("a track of a Topic channel gets its artist from the channel", async () => {
  yt.setClientFactory(clientOf(fixture("playlist-basic")));
  const r = await yt.youtube.read(LINK, null);
  const named = core.matchInternals.trackMatchNames(r.playlist.tracks);
  assert.ok(named.get("youtube:aaaaaaaaaa2").some((n) => /Kora Lind - Paper Moon/.test(n)), JSON.stringify(named.get("youtube:aaaaaaaaaa2")));
  assert.ok(named.get("youtube:aaaaaaaaaa1").every((n) => !/official video/i.test(n)), JSON.stringify(named.get("youtube:aaaaaaaaaa1")));
});

// ---------------- matching ----------------

test("a 3:30 radio edit is matched with a 6:40 file of the same name and marked longer", async () => {
  yt.setClientFactory(clientOf(fixture("playlist-radio-edit")));
  const r = await yt.youtube.read("https://www.youtube.com/playlist?list=PLradio", null);
  const f = { name: "/m/Linds - Kick It (Radio Edit).wav", base: "Linds - Kick It (Radio Edit).wav", path: "/m/Linds - Kick It (Radio Edit).wav", dur: 400, fmt: ["pcm_s16le", 44100, 16], tags: ["", "", ""] };
  const { matchFiles, trackMatchNames } = core.matchInternals;
  const m = matchFiles([f], r.playlist.tracks, new Map(), new Map(), trackMatchNames(r.playlist.tracks), new Map());
  const id = "youtube:bbbbbbbbbb1";
  assert.ok(m.matched.has(id), "matched");
  assert.strictEqual(m.doubt.get(id)?.why, "longer");
});

// ---------------- the library ----------------

test("a YouTube playlist is added, kept apart from SoundCloud's and refreshed like it", async () => {
  yt.setClientFactory(clientOf(fixture("playlist-basic")));
  const view = await core.libraryOp({ op: "add", url: "https://youtu.be/dQw4w9WgXcQ?list=PLmadeup1" });
  assert.strictEqual(view.fetch_report.unreadable, 2);
  const lib = core.STATE.libraries.find((l) => l.id === core.STATE.active);
  assert.deepStrictEqual([lib.source, lib.url, lib.playlist.tracks.length], ["youtube", LINK, 3]);
  assert.deepStrictEqual(view.libraries.map((l) => l.source), ["youtube"]);
  assert.ok(view.tracks.every((t) => typeof t.id === "string" && t.id.startsWith("youtube:")));
  const again = await core.libraryOp({ op: "add", url: "https://www.youtube.com/playlist?list=PLmadeup1" });
  assert.strictEqual(again.library_known, true);   // the same playlist is not added twice
  assert.strictEqual(core.STATE.libraries.length, 1);
  assert.strictEqual(await code(core.libraryOp({ op: "set_url", url: "https://soundcloud.com/a/sets/b" })), "link_other_source");
  assert.strictEqual(await code(core.libraryOp({ op: "add", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" })), "url_not_full");
  for (const u of ["https://studio.youtube.com/playlist/PLmadeup/videos", "https://www.youtube.com.evil.test/playlist?list=PLx", "https://example.com/house"])
    assert.strictEqual(await code(core.libraryOp({ op: "add", url: u })), "url_not_full", u);
  assert.strictEqual(core.STATE.libraries.length, 1, "none of those added a playlist");
  assert.strictEqual(await code(core.libraryOp({ op: "add", url: "https://www.youtube.com/playlist?list=WL" })), "yt_list_unsupported");
  const fetched = await core.refresh();
  assert.ok(fetched, "refresh answers");
  assert.strictEqual(core.STATE.libraries[0].playlist.tracks.length, 3);
});

test("a row the parser can't make of what YouTube sent fails the read and the stored playlist stays as it was", async () => {
  const good = playlistPage([classic("ffffffffff1", "Kept - Row", "Chan", 180), classic("ffffffffff2", "Assigned - Row", "Chan", 200)]);
  const serve = (body) => yt.setFetch(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
  yt.setClientFactory(null);
  serve(good);
  try {
    const view = await core.libraryOp({ op: "add", url: "https://www.youtube.com/playlist?list=PLreal" });
    const lib = core.STATE.libraries.find((l) => l.id === core.STATE.active);
    assert.strictEqual(lib.playlist.tracks.length, 2);
    const before = JSON.stringify(lib.playlist);
    // a row of a kind the parser doesn't know, a row it can't parse, and a row it can't parse among others
    const broken = {
      unknown: [classic("ffffffffff1", "Kept - Row", "Chan", 180), { somethingNewRenderer: { videoId: "ffffffffff2" } }],
      unparsed: [classic("ffffffffff1", "Kept - Row", "Chan", 180), { playlistVideoRenderer: { videoId: "ffffffffff2", title: 5 } }],
    };
    for (const [name, rows] of Object.entries(broken)) {
      serve(playlistPage(rows));
      assert.strictEqual(await code(core.fetchPlaylist(lib)), "yt_unreadable", name);
      assert.strictEqual(JSON.stringify(lib.playlist), before, name + ": the playlist is as it was");
    }
    // the same page without the broken row is a complete list: the removed video goes, as it should
    serve(playlistPage([classic("ffffffffff1", "Kept - Row", "Chan", 180)]));
    await core.fetchPlaylist(lib);
    assert.deepStrictEqual(lib.playlist.tracks.map((t) => t.id), ["youtube:ffffffffff1"]);
    assert.ok(view);
  } finally { yt.setFetch(null); }
});

test("removing a playlist of this computer takes its cue-template choice along, so sync never sees it", async () => {
  const [first, second] = core.STATE.libraries;
  assert.ok(first.uid && second.uid && first.source === "youtube" && second.source === "youtube");
  core.STATE.settings = { ...(core.STATE.settings || {}), cue_template_libs: { [first.uid]: "tplone", [second.uid]: "tpltwo" } };
  await core.libraryOp({ op: "remove", id: second.id });
  assert.deepStrictEqual(core.STATE.settings.cue_template_libs, { [first.uid]: "tplone" });
});

(async () => {
  for (const run of pending) await run();
  assert.strictEqual(netCalls, 0, "the global fetch was never called");
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
