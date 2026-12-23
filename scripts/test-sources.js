/* Offline checks of the YouTube source (src/sources/youtube.ts) and of what the source layer does with it:
 * which links it recognises, how a playlist with continuations, repeats and unplayable items is read, how its
 * titles are cleaned, and that a radio edit is matched with the longer file of the same name. The real client of
 * youtubei.js runs; its requests go through `setFetch` to raw answers in YouTube's shape built here (invented ids,
 * titles and channels); the global fetch throws, so nothing here can reach the network.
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
const code = async (p) => { try { await p; } catch (e) { return e.code || e.body?.error || e.message; } return null; };

// ---------------- the links ----------------

test("a playlist link copied without its https:// is the same link", () => {
  const { recogniseOther } = require("../dist/sources");
  for (const u of ["www.youtube.com/playlist?list=PLabcdefghijklmnop", "music.apple.com/pl/playlist/x/pl.u-abc123", "tidal.com/browse/playlist/11111111-2222-3333-4444-555555555555"]) {
    assert.ok(recogniseOther("https://" + u), u);
    assert.deepStrictEqual(recogniseOther(" " + u + " "), recogniseOther("https://" + u), u);
  }
  assert.strictEqual(recogniseOther("ftp://www.youtube.com/playlist?list=PLabcdefghijklmnop"), null);
});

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

// ---------------- YouTube's raw answers (invented ids, titles and channels) ----------------

const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
/** a row of today's layout: a video lockup (the length only as the badge's text) */
const lockup = (id, title, channel, duration, type = "VIDEO") => ({ lockupViewModel: { contentId: id, contentType: "LOCKUP_CONTENT_TYPE_" + type,
  contentImage: { thumbnailViewModel: { image: { sources: [{ url: "https://i.ytimg.com/x.jpg", width: 10, height: 10 }] },
    overlays: duration ? [{ thumbnailOverlayHoverViewModel: {} }, { thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: duration } }] } }] : [] } },
  metadata: { lockupMetadataViewModel: { title: { content: title }, metadata: { contentMetadataViewModel: { metadataRows: [
    { metadataParts: [{ text: { content: channel } }] }, { metadataParts: [{ text: { content: "1M views" } }, { text: { content: "2 years ago" } }] }] } } } } } });
/** a private or deleted video: no title, no length badge, "No views" where the channel would be */
const gone = (id) => ({ lockupViewModel: { contentId: id, contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
  contentImage: { thumbnailViewModel: { image: { sources: [] }, overlays: [] } },
  metadata: { lockupMetadataViewModel: { metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: "No views" } }] }] } } } } } });
/** a row of the older layout */
const classic = (id, title, channel, seconds, playable = true) => ({ playlistVideoRenderer: { videoId: id, title: { runs: [{ text: title }] },
  shortBylineText: { runs: [{ text: channel }] }, lengthSeconds: String(seconds), lengthText: { simpleText: "3:00" }, isPlayable: playable, index: { simpleText: "1" } } });
/** a Short, in its two forms */
const reel = (id, title) => ({ reelItemRenderer: { videoId: id, headline: { simpleText: title }, viewCountText: { simpleText: "1K views" } } });
const shortLockup = (id, title) => ({ shortsLockupViewModel: { entityId: "shorts-shelf-item-" + id,
  onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: id } } }, overlayMetadata: { primaryText: { content: title }, secondaryText: { content: "1K views" } } } });
/** the continuation that ends a page when there is more: today's and the older one */
const more = (token) => ({ continuationItemViewModel: { trigger: "CONTINUATION_TRIGGER_ON_ITEM_SHOWN",
  continuationCommand: { innertubeCommand: { continuationCommand: { token, request: "CONTINUATION_REQUEST_TYPE_BROWSE" } } } } });
const moreOld = (token) => ({ continuationItemRenderer: { trigger: "CONTINUATION_TRIGGER_ON_ITEM_SHOWN",
  continuationEndpoint: { continuationCommand: { token, request: "CONTINUATION_REQUEST_TYPE_BROWSE" } } } });
/** the stated total as YouTube writes it in the header and in the side bar ("62 videos", "1,560 videos") */
const totalText = (n) => n === 0 ? "No videos" : n.toLocaleString("en-US") + (n === 1 ? " video" : " videos");
/** page 1 of a playlist: `rows` are the item section's entries (old: inside a playlistVideoListRenderer); the section
 *  list ends with a continuation of its own that is no page of rows (an unknown token: following it fails the test) */
function page1(rows, { title = "Made-up list", total = null, old = false, sidebar = true, notice = null } = {}) {
  const section = { itemSectionRenderer: { contents: old ? [{ playlistVideoListRenderer: { playlistId: "PLx", contents: rows } }] : rows } };
  const metaRows = [{ metadataParts: [{ avatarStack: { avatarStackViewModel: { text: { content: "by Made-up Owner" } } } }] },
    { metadataParts: [{ text: { content: "Playlist" } }, ...(total === null ? [] : [{ text: { content: totalText(total) } }]), { text: { content: "Last updated on Nov 1, 2026" } }] }];
  return {
    responseContext: {},
    contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { selected: true, content: { sectionListRenderer: { contents: [
      section, more("section-list-token-not-a-page")] } } } }] } },
    header: { pageHeaderRenderer: { pageTitle: title, content: { pageHeaderViewModel: { title: { dynamicTextViewModel: { text: { content: title } } },
      metadata: { contentMetadataViewModel: { metadataRows: metaRows } } } } } },
    ...(notice ? { alerts: [{ alertWithButtonRenderer: { type: "INFO", text: { simpleText: notice } } }] } : {}),
    metadata: { playlistMetadataRenderer: { title } },
    ...(sidebar && total !== null ? { sidebar: { playlistSidebarRenderer: { items: [{ playlistSidebarPrimaryInfoRenderer: { stats: [
      total === 0 ? { simpleText: "No videos" } : { runs: [{ text: total.toLocaleString("en-US") }, { text: total === 1 ? " video" : " videos" }] },
      { simpleText: "12 views" }] } }] } } } : {}),
  };
}
/** a later page: the rows of one append action (or the older reload command) */
const next = (rows) => ({ responseContext: {}, onResponseReceivedActions: [{ appendContinuationItemsAction: { targetId: "PLx", continuationItems: rows } }] });
const nextReload = (rows) => ({ responseContext: {}, onResponseReceivedActions: [{ reloadContinuationItemsCommand: { targetId: "PLx", slot: "RELOAD_CONTINUATION_SLOT_BODY", continuationItems: rows } }] });
/** a playlist YouTube doesn't have: no contents, an error alert */
const missing = { responseContext: {}, alerts: [{ alertRenderer: { type: "ERROR", text: { runs: [{ text: "The playlist does not exist." }] } } }] };

/** Answers the real client's requests by what they ask for: `pages` maps a page 1 ("VL<list>") or a continuation token to
 *  an answer, a Response, or a function giving one (a promise: a request held until the test lets it go); /config gets {}.
 *  `asked` collects each browse request's body. A request nobody expects fails like a lost connection. */
function serveBy(pages, asked = []) {
  yt.setFetch(async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (!/\/youtubei\/v1\/browse$/.test(new URL(url).pathname)) return json({});
    const req = JSON.parse(String(init?.body || "{}"));
    asked.push(req);
    const got = pages[req.continuation || req.browseId];
    if (got === undefined) throw new Error("no answer for " + (req.continuation || req.browseId));
    const body = typeof got === "function" ? await got(init) : got;
    return body instanceof Response ? body : json(body);
  });
  return asked;
}
/** a request held until the test lets it go, and a promise that tells when it came */
const held = () => { let open, asked; const came = new Promise((ok) => { asked = ok; }); const gate = new Promise((ok) => { open = ok; }); return { came, open: () => open(), answer: (body) => () => { asked(); return gate.then(() => body); } }; };
const link = (list) => "https://www.youtube.com/playlist?list=" + list;
const readList = (list, prev = null) => yt.youtube.read(link(list), prev);
const v = (c, i) => (c.repeat(9) + String(i).padStart(2, "0")).slice(0, 11);   // an invented video id, 11 characters

// ---------------- reading ----------------

test("one page: rows in order with title, channel and length; page 1 asks for the hidden videos too", async () => {
  const asked = serveBy({ VLPLone00001: page1([
    lockup(v("a", 1), "Mira Vale - Glasshouse (Official Video)", "Mira Vale Music", "3:35"),
    lockup(v("a", 2), "Paper Moon", "Kora Lind - Topic", "1:02:03"),
    lockup(v("a", 3), "Blocked Here - Still A Row", "Nox ArdenVEVO", "4:01"),   // blocked in one country: an ordinary row
  ], { total: 3 }) });
  try {
    const r = await readList("PLone00001");
    assert.deepStrictEqual(asked, [{ browseId: "VLPLone00001", params: "wgYCCAA=" }].map((x) => ({ ...asked[0], ...x })));
    assert.strictEqual(asked.length, 1, "the section list's own continuation is not followed");
    assert.deepStrictEqual(r.playlist.tracks.map((t) => [t.id, t.title, t.user, t.pub_artist, t.dur]), [
      ["youtube:" + v("a", 1), "Mira Vale - Glasshouse (Official Video)", "Mira Vale Music", null, 215],
      ["youtube:" + v("a", 2), "Paper Moon", "Kora Lind", "Kora Lind", 3723],
      ["youtube:" + v("a", 3), "Blocked Here - Still A Row", "Nox Arden", null, 241]]);
    assert.deepStrictEqual([r.playlist.title, r.playlist.url, r.unreadable, r.ids.length], ["Made-up list", link("PLone00001"), 0, 3]);
    const a = r.playlist.tracks[0];
    assert.deepStrictEqual([a.url, a.added], ["https://www.youtube.com/watch?v=" + v("a", 1), 0]);
    assert.ok(a.art.startsWith("https://i.ytimg.com/vi/" + v("a", 1) + "/"));
  } finally { yt.setFetch(null); }
});

test("three pages through their continuations, in order; a total in the side bar alone counts too", async () => {
  const asked = serveBy({
    VLPLthree001: page1([lockup(v("b", 1), "One", "Chan", "3:00"), lockup(v("b", 2), "Two", "Chan", "3:00"), more("tok-b2")], { total: 5 }),
    "tok-b2": next([lockup(v("b", 3), "Three", "Chan", "3:00"), lockup(v("b", 4), "Four", "Chan", "3:00"), more("tok-b3")]),
    "tok-b3": next([lockup(v("b", 5), "Five", "Chan", "3:00")]),
  });
  try {
    const r = await readList("PLthree001");
    assert.deepStrictEqual(r.playlist.tracks.map((t) => t.title), ["One", "Two", "Three", "Four", "Five"]);
    assert.deepStrictEqual(asked.map((x) => x.continuation || x.browseId), ["VLPLthree001", "tok-b2", "tok-b3"]);
  } finally { yt.setFetch(null); }
});

test("duplicates: the first place of a video wins and the total counts every entry", async () => {
  serveBy({
    VLPLdup00001: page1([lockup(v("c", 1), "First", "Chan", "3:00"), lockup(v("c", 2), "Second", "Chan", "3:00"), more("tok-c")], { total: 4 }),
    "tok-c": next([lockup(v("c", 1), "First Again", "Other", "9:00"), lockup(v("c", 3), "Third", "Chan", "3:00")]),
  });
  try {
    const r = await readList("PLdup00001");
    assert.deepStrictEqual(r.playlist.tracks.map((t) => [t.title, t.dur]), [["First", 180], ["Second", 180], ["Third", 180]]);
    assert.deepStrictEqual([r.ids.length, r.unreadable], [3, 0]);
  } finally { yt.setFetch(null); }
});

test("a row without a length badge (a stream recording) reads with length 0; a lockup of a playlist is no track", async () => {
  serveBy({ VLPLbadge001: page1([lockup(v("d", 1), "Live Set", "Chan", ""), lockup(v("d", 2), "Badge Not A Time", "Chan", "LIVE"),
    lockup("PLnotavideo1234567890123456789012", "Another playlist", "Somebody", "", "PLAYLIST")], { total: 3 }) });
  try {
    const r = await readList("PLbadge001");
    assert.deepStrictEqual(r.playlist.tracks.map((t) => [t.title, t.dur]), [["Live Set", 0], ["Badge Not A Time", 0]]);
    assert.strictEqual(r.unreadable, 1);
  } finally { yt.setFetch(null); }
});

test("a podcast playlist states its total in episodes", async () => {
  const body = page1([lockup(v("e", 1), "Episode One", "Chan", "58:00"), lockup(v("e", 2), "Episode Two", "Chan", "1:01:00")], { total: 3, sidebar: false });
  body.header.pageHeaderRenderer.content.pageHeaderViewModel.metadata.contentMetadataViewModel.metadataRows[1].metadataParts[1].text.content = "3 episodes";
  serveBy({ VLPLpod00001: body });
  try { assert.strictEqual(await code(readList("PLpod00001")), "yt_unreadable", "2 rows of 3 episodes"); }
  finally { yt.setFetch(null); }
  body.header.pageHeaderRenderer.content.pageHeaderViewModel.metadata.contentMetadataViewModel.metadataRows[1].metadataParts[1].text.content = "2 episodes";
  serveBy({ VLPLpod00001: body });
  try { assert.strictEqual((await readList("PLpod00001")).playlist.tracks.length, 2); }
  finally { yt.setFetch(null); }
});

test("a page with no stated total is read by its structure alone", async () => {
  serveBy({ VLPLnototal1: page1([lockup(v("f", 1), "One", "Chan", "3:00"), more("tok-f")]), "tok-f": next([lockup(v("f", 2), "Two", "Chan", "3:00")]) });
  try { assert.deepStrictEqual((await readList("PLnototal1")).playlist.tracks.map((t) => t.title), ["One", "Two"]); }
  finally { yt.setFetch(null); }
});

test("the older layout: classic rows and Shorts in a playlistVideoListRenderer, its continuation, append and reload", async () => {
  for (const cont of [next, nextReload]) {
    serveBy({
      VLPLold00001: page1([classic(v("g", 1), "Classic - One", "Classic Channel", 190), lockup(v("g", 2), "Lockup - Two", "Chan", "3:00"),
        classic(v("g", 3), "Private", "", 0, false), reel(v("g", 5), "Short - Five"), moreOld("tok-g")], { total: 7, old: true }),
      "tok-g": cont([classic(v("g", 4), "Classic - Four", "Chan", 200), shortLockup(v("g", 6), "Short - Six"), classic(v("g", 1), "Classic - One Again", "Chan", 999)]),
    });
    try {
      const r = await readList("PLold00001");
      assert.deepStrictEqual(r.playlist.tracks.map((t) => [t.id, t.title, t.dur]), [["youtube:" + v("g", 1), "Classic - One", 190], ["youtube:" + v("g", 2), "Lockup - Two", 180],
        ["youtube:" + v("g", 5), "Short - Five", 0], ["youtube:" + v("g", 4), "Classic - Four", 200], ["youtube:" + v("g", 6), "Short - Six", 0]]);
      assert.deepStrictEqual([r.unreadable, r.ids.length], [1, 6]);
    } finally { yt.setFetch(null); }
  }
});

test("an empty playlist: no rows and the answer itself states no videos", async () => {
  const body = page1([], { title: "Made-up empty list", total: 0 });
  body.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents[0].itemSectionRenderer.contents =
    [{ messageRenderer: { text: { simpleText: "There are no videos in this playlist yet" } } }];
  serveBy({ VLPLempty001: body });
  try {
    const r = await readList("PLempty001");
    assert.deepStrictEqual([r.playlist.title, r.playlist.tracks, r.unreadable], ["Made-up empty list", [], 0]);
  } finally { yt.setFetch(null); }
  serveBy({ VLPLempty001: page1([], { title: "Made-up empty list", total: 0, old: true }) });
  try { assert.deepStrictEqual((await readList("PLempty001")).playlist.tracks, [], "an empty list of the older layout"); }
  finally { yt.setFetch(null); }
});

test("a title that reads like a count is no stated total", async () => {
  const body = page1([lockup(v("t", 1), "One", "Chan", "3:00"), lockup(v("t", 2), "Two", "Chan", "3:00")], { title: "100 videos", total: 2 });
  body.sidebar.playlistSidebarRenderer.items[0].playlistSidebarPrimaryInfoRenderer.title = { runs: [{ text: "100 videos" }] };
  serveBy({ VLPLtitle001: body });
  try { assert.deepStrictEqual((await readList("PLtitle001")).playlist.tracks.map((t) => t.title), ["One", "Two"]); }
  finally { yt.setFetch(null); }
});

test("the errors say what went wrong: offline, missing, unreadable, not a link of YouTube", async () => {
  const netError = Object.assign(new Error("getaddrinfo ENOTFOUND"), { cause: { code: "ENOTFOUND" } });
  yt.setFetch(async () => { throw netError; });
  try { assert.strictEqual(await code(readList("PLerr000001")), "yt_offline"); } finally { yt.setFetch(null); }
  serveBy({ VLPLerr000001: missing });
  try { assert.strictEqual(await code(readList("PLerr000001")), "yt_not_found"); } finally { yt.setFetch(null); }
  serveBy({ VLPLerr000001: json(missing, 404) });
  try { assert.strictEqual(await code(readList("PLerr000001")), "yt_not_found", "the same alert with a status of 404"); } finally { yt.setFetch(null); }
  serveBy({ VLPLerr000001: new Response("<html>Unexpected", { status: 200, headers: { "content-type": "text/html" } }) });
  try { assert.strictEqual(await code(readList("PLerr000001")), "yt_unreadable"); } finally { yt.setFetch(null); }
  assert.strictEqual(await code(yt.youtube.read("https://soundcloud.com/a/sets/b", null)), "url_not_full");
});

/** a server on this computer that answers the client's own requests, method, path and body as sent: /config gets {},
 *  a browse request gets the headers and the start of a body, then `how` ("stall": nothing more; "drop": the connection
 *  is cut). `seen` collects the browse requests that reached it. */
async function loopback(how) {
  const http = require("http");
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      if (!/\/youtubei\/v1\/browse$/.test(req.url.split("?")[0])) { res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); return; }
      seen.push({ method: req.method, path: req.url.split("?")[0], body: JSON.parse(body || "{}") });
      res.writeHead(200, { "content-type": "application/json", "content-length": "100000" });
      res.write('{"contents":', () => { if (how === "drop") setTimeout(() => res.socket.destroy(), 20); });
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  // only this computer is reached, with the request the client made
  yt.setFetch(async (input, init) => {
    const req = new Request(input, init);
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
    return realFetch(`http://127.0.0.1:${port}${new URL(req.url).pathname}`, { method: req.method, headers: req.headers, body, signal: init?.signal });
  });
  return { seen, close: () => { server.closeAllConnections?.(); server.close(); } };
}

test("a connection that stalls after the headers ends at the deadline as offline", async () => {
  const srv = await loopback("stall");
  yt.setTimeoutMs(300);
  const t0 = Date.now();
  try {
    assert.strictEqual(await code(readList("PLstall0001")), "yt_offline");
    assert.ok(Date.now() - t0 < 3000, "ended in " + (Date.now() - t0) + " ms");
    assert.deepStrictEqual(srv.seen.map((x) => [x.method, x.path, x.body.browseId]), [["POST", "/youtubei/v1/browse", "VLPLstall0001"]], "the request reached the server");
  } finally { yt.setTimeoutMs(null); yt.setFetch(null); srv.close(); }
});

test("a connection cut in the middle of an answer is offline, not an answer DJ HQ can't read", async () => {
  const srv = await loopback("drop");
  try {
    assert.strictEqual(await code(readList("PLdrop00001")), "yt_offline");
    assert.strictEqual(srv.seen.length, 1, "the request reached the server");
  } finally { yt.setFetch(null); srv.close(); }
});

test("two reads at the same time share nothing: a failing one does not touch the other", async () => {
  const A = "PLaaaaaaaaa1", B = "PLbbbbbbbbb1";
  const a = held(), b = held();
  serveBy({
    ["VL" + A]: page1([lockup(v("h", 1), "A - One", "Chan", "3:00"), more("tok-a")], { total: 2 }),
    "tok-a": a.answer(next([{ somethingNewViewModel: { contentId: v("h", 2) } }])),
    ["VL" + B]: page1([lockup(v("i", 1), "B - One", "Chan", "3:00"), more("tok-b")], { total: 2 }),
    "tok-b": b.answer(next([lockup(v("i", 2), "B - Two", "Chan", "3:00")])),
  });
  try {
    const readA = code(readList(A)), readB = readList(B);
    await Promise.all([a.came, b.came]);
    a.open();
    assert.strictEqual(await readA, "yt_unreadable", "A");
    b.open();
    assert.deepStrictEqual((await readB).playlist.tracks.map((t) => t.title), ["B - One", "B - Two"]);
    // and the other way round: B waits on its continuation while A fails and ends first
    const again = held();
    serveBy({ ["VL" + A]: page1([lockup(v("h", 1), "A - One", "Chan", "3:00")], { total: 2 }),
      ["VL" + B]: page1([lockup(v("i", 1), "B - One", "Chan", "3:00"), more("tok-b")], { total: 2 }),
      "tok-b": again.answer(next([lockup(v("i", 2), "B - Two", "Chan", "3:00")])) });
    const readB2 = readList(B);
    await again.came;
    assert.strictEqual(await code(readList(A)), "yt_unreadable", "A: 1 row of 2");
    again.open();
    assert.deepStrictEqual((await readB2).playlist.tracks.map((t) => t.title), ["B - One", "B - Two"]);
  } finally { yt.setFetch(null); }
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

test("a Topic channel gives the artist; a collaboration's channel text does not, the title's own artist comes first", async () => {
  serveBy({ VLPLartist01: page1([
    lockup(v("j", 1), "Mira Vale - Glasshouse (Official Video)", "Mira Vale Music", "3:35"),
    lockup(v("j", 2), "Paper Moon", "Kora Lind - Topic", "3:08"),
    lockup(v("j", 3), "Lio Brandt & Sela - Night Swim", "Lio Brandt and 2 more", "3:20"),
  ], { total: 3 }) });
  try {
    const r = await readList("PLartist01");
    assert.strictEqual(r.playlist.tracks[2].pub_artist, null, "a collaboration's channel text is no artist name");
    const named = core.matchInternals.trackMatchNames(r.playlist.tracks);
    assert.ok(named.get("youtube:" + v("j", 2)).some((n) => /Kora Lind - Paper Moon/.test(n)), JSON.stringify(named.get("youtube:" + v("j", 2))));
    assert.ok(named.get("youtube:" + v("j", 1)).every((n) => !/official video/i.test(n)), JSON.stringify(named.get("youtube:" + v("j", 1))));
    assert.strictEqual(named.get("youtube:" + v("j", 3))[0], "Lio Brandt & Sela - Night Swim", JSON.stringify(named.get("youtube:" + v("j", 3))));
  } finally { yt.setFetch(null); }
});

// ---------------- matching ----------------

test("a 3:30 radio edit is matched with a 6:40 file of the same name and marked longer", async () => {
  serveBy({ VLPLradio0001: page1([lockup("bbbbbbbbbb1", "Linds - Kick It (Radio Edit)", "Linds", "3:30")], { total: 1 }) });
  let r;
  try { r = await readList("PLradio0001"); } finally { yt.setFetch(null); }
  const f = { name: "/m/Linds - Kick It (Radio Edit).wav", base: "Linds - Kick It (Radio Edit).wav", path: "/m/Linds - Kick It (Radio Edit).wav", dur: 400, fmt: ["pcm_s16le", 44100, 16], tags: ["", "", ""] };
  const { matchFiles, trackMatchNames } = core.matchInternals;
  const m = matchFiles([f], r.playlist.tracks, new Map(), new Map(), trackMatchNames(r.playlist.tracks), new Map());
  const id = "youtube:bbbbbbbbbb1";
  assert.ok(m.matched.has(id), "matched");
  assert.strictEqual(m.doubt.get(id)?.why, "longer");
});

// ---------------- the library ----------------

const BASIC = "PLmadeup1";
const basicPages = () => ({
  ["VL" + BASIC]: page1([lockup(v("k", 1), "Mira Vale - Glasshouse", "Mira Vale Music", "3:35"), lockup(v("k", 2), "Paper Moon", "Kora Lind - Topic", "3:08"),
    gone(v("k", 3)), more("tok-k")], { title: "Made-up warm up", total: 5 }),
  "tok-k": next([lockup(v("k", 1), "Mira Vale - Glasshouse", "Mira Vale Music", "3:35"), lockup(v("k", 4), "Blue Hour", "Nox ArdenVEVO", "5:01")]),
});

test("a YouTube playlist is added, kept apart from SoundCloud's and refreshed like it", async () => {
  serveBy(basicPages());
  try {
    const view = await core.libraryOp({ op: "add", url: "https://youtu.be/dQw4w9WgXcQ?list=" + BASIC });
    assert.strictEqual(view.fetch_report.unreadable, 1);
    const lib = core.STATE.libraries.find((l) => l.id === core.STATE.active);
    assert.deepStrictEqual([lib.source, lib.url, lib.playlist.tracks.length], ["youtube", link(BASIC), 3]);
    assert.deepStrictEqual(view.libraries.map((l) => l.source), ["youtube"]);
    assert.ok(view.tracks.every((t) => typeof t.id === "string" && t.id.startsWith("youtube:")));
    const again = await core.libraryOp({ op: "add", url: link(BASIC) });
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
  } finally { yt.setFetch(null); }
});

test("a second read keeps first-seen times; a track new to a known playlist is stamped with now", async () => {
  serveBy(basicPages());
  try {
    const first = await readList(BASIC);
    const prev = { ...first.playlist, tracks: first.playlist.tracks.map((t) => ({ ...t, added: 1000 })) };
    const again = await readList(BASIC, prev);
    assert.deepStrictEqual(again.playlist.tracks.map((t) => t.added), [1000, 1000, 1000]);
    const added = (await readList(BASIC, { ...prev, tracks: prev.tracks.slice(0, 1) })).playlist.tracks.find((t) => t.id === "youtube:" + v("k", 4));
    assert.ok(added.added > 0, "a track new to a known playlist is stamped with now");
  } finally { yt.setFetch(null); }
});

test("removing a playlist of this computer takes its cue-template choice along, so sync never sees it", async () => {
  serveBy({ VLPLsecond01: page1([lockup(v("l", 1), "Only", "Chan", "3:00")], { total: 1 }) });
  try { await core.libraryOp({ op: "add", url: link("PLsecond01") }); } finally { yt.setFetch(null); }
  const [first, second] = core.STATE.libraries;
  assert.ok(first.uid && second.uid && first.source === "youtube" && second.source === "youtube");
  core.STATE.settings = { ...(core.STATE.settings || {}), cue_template_libs: { [first.uid]: "tplone", [second.uid]: "tpltwo" } };
  await core.libraryOp({ op: "remove", id: second.id });
  assert.deepStrictEqual(core.STATE.settings.cue_template_libs, { [first.uid]: "tplone" });
});

// ---------------- a read proven complete, or no change ----------------

const SAFE = "PLsafe00001";
const s = (i) => v("s", i);
const safeRows = () => [lockup(s(1), "One - Row", "Chan", "3:00"), lockup(s(2), "Two - Row", "Chan", "3:20")];
const goodSafe = () => ({ ["VL" + SAFE]: page1([...safeRows(), more("tok-s")], { total: 3 }), "tok-s": next([lockup(s(3), "Three - Row", "Chan", "3:30")]) });
const reopen = () => { core.saveState(); core.shutdown(); core.init(tmp, false); };
const safeLib = () => core.STATE.libraries.find((l) => l.url === link(SAFE));
/** the stored playlist and the files pinned to its rows (by hand too) */
const stored = () => JSON.stringify([safeLib().playlist, core.STATE.assigned, core.STATE.by_hand]);
const PINNED = () => path.join(tmp, "music", "Invented - Two.wav");

test("a complete three-row playlist is added and a file is pinned to its second row", async () => {
  serveBy(goodSafe());
  try {
    await core.libraryOp({ op: "add", url: link(SAFE) });
    assert.deepStrictEqual(safeLib().playlist.tracks.map((t) => t.id), [1, 2, 3].map((i) => "youtube:" + s(i)));
    core.STATE.assigned["youtube:" + s(2)] = PINNED();
    core.STATE.by_hand = { ...(core.STATE.by_hand || {}), ["youtube:" + s(2)]: true };
    reopen();
    assert.strictEqual(core.STATE.assigned["youtube:" + s(2)], PINNED(), "the pin is stored");
  } finally { yt.setFetch(null); }
});

test("a private row keeps its stored row and its pinned file and counts as unreadable", async () => {
  serveBy({ ["VL" + SAFE]: page1([lockup(s(1), "One - Row", "Chan", "3:00"), gone(s(2)), more("tok-s")], { total: 3 }),
    "tok-s": next([lockup(s(3), "Three - Row", "Chan", "3:30")]) });
  try {
    const two = JSON.stringify(safeLib().playlist.tracks.find((t) => t.id === "youtube:" + s(2)));
    const r = await core.fetchPlaylist(safeLib());
    assert.strictEqual(r.unreadable, 1);
    reopen();
    assert.deepStrictEqual(safeLib().playlist.tracks.map((t) => t.id), [1, 2, 3].map((i) => "youtube:" + s(i)));
    assert.strictEqual(JSON.stringify(safeLib().playlist.tracks[1]), two, "the private row is as it was");
    assert.strictEqual(core.STATE.assigned["youtube:" + s(2)], PINNED(), "its file stays pinned");
  } finally { yt.setFetch(null); }
});

/** page 1 stating no videos whose list holds `rows` */
const zeroWith = (rows, opts = {}) => { const body = page1([], { total: 0, ...opts });
    body.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents[0].itemSectionRenderer.contents = rows;
    return body; };
/** a page 2 whose answer never comes: the deadline ends it */
const never = (init) => new Promise((ok, no) => init.signal.addEventListener("abort", () => no(new Error("aborted")), { once: true }));
const unproven = {
  "the total is larger than the rows": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([...safeRows(), more("tok-s")], { total: 4 }), "tok-s": next([lockup(s(3), "Three - Row", "Chan", "3:30")]) } },
  "an unknown entry on page 1": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([lockup(s(1), "One - Row", "Chan", "3:00"), { somethingNewViewModel: { contentId: s(2) } }, more("tok-s")], { total: 3 }), "tok-s": next([lockup(s(3), "Three - Row", "Chan", "3:30")]) } },
  "an unknown entry on page 2": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([...safeRows(), more("tok-s")], { total: 3 }), "tok-s": next([{ somethingNewViewModel: { contentId: s(3) } }]) } },
  "page 2 without a container": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([...safeRows(), more("tok-s")], { total: 3 }), "tok-s": { responseContext: {}, onResponseReceivedActions: [] } } },
  "page 2's action without its items": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([...safeRows(), more("tok-s")], { total: 3 }), "tok-s": { responseContext: {}, onResponseReceivedActions: [{ appendContinuationItemsAction: { targetId: "PLx" } }] } } },
  "a continuation token seen twice": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([...safeRows(), more("tok-s")]), "tok-s": next([lockup(s(3), "Three - Row", "Chan", "3:30"), more("tok-s")]) } },
  "a continuation before the end of a page": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([lockup(s(1), "One - Row", "Chan", "3:00"), more("tok-s"), lockup(s(2), "Two - Row", "Chan", "3:20")]), "tok-s": next([lockup(s(3), "Three - Row", "Chan", "3:30")]) } },
  "a video row without its title": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([lockup(s(1), "One - Row", "Chan", "3:00"), lockup(s(2), "", "Chan", "3:20"), more("tok-s")], { total: 3 }), "tok-s": next([lockup(s(3), "Three - Row", "Chan", "3:30")]) } },
  "page 2 failing": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([...safeRows(), more("tok-s")], { total: 3 }), "tok-s": json({ error: { code: 500 } }, 500) } },
  "page 2 lost on the way": { code: "yt_offline", pages: { ["VL" + SAFE]: page1([...safeRows(), more("tok-s")], { total: 3 }) } },
  "page 2 timing out": { code: "yt_offline", timeout: 150, pages: { ["VL" + SAFE]: page1([...safeRows(), more("tok-s")], { total: 3 }), "tok-s": never } },
  "only the notice about hidden videos": { code: "yt_unreadable", pages: { ["VL" + SAFE]: (() => {
    const body = page1([], { total: 3, notice: "1 unavailable video is hidden" });
    body.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents[0].itemSectionRenderer.contents =
      [{ messageRenderer: { text: { simpleText: "1 unavailable video is hidden" } } }];
    return body; })() } },
  "a notice and no total": { code: "yt_unreadable", pages: { ["VL" + SAFE]: (() => {
    const body = page1([]);
    body.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents[0].itemSectionRenderer.contents =
      [{ messageRenderer: { text: { simpleText: "1 unavailable video is hidden" } } }];
    return body; })() } },
  "no rows at all and no total": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([]) } },
  "rows in a second list beside the first": { code: "yt_unreadable", pages: { ["VL" + SAFE]: (() => {
    const body = page1(safeRows(), { total: 2 });
    body.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents.unshift({ itemSectionRenderer: { contents: [lockup(s(3), "Three - Row", "Chan", "3:30")] } });
    return body; })() } },
  "the playlist is missing": { code: "yt_not_found", pages: { ["VL" + SAFE]: missing } },
  "a stated zero with only the notice about hidden videos": { code: "yt_unreadable", pages: { ["VL" + SAFE]: (() => {
    const body = page1([], { total: 0 });
    body.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents[0].itemSectionRenderer.contents =
      [{ messageRenderer: { text: { simpleText: "3 unavailable videos are hidden" } } }];
    return body; })() } },
  "a stated zero, an empty list and an alert that videos are hidden": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([], { total: 0, notice: "3 unavailable videos are hidden" }) } },
  "an empty later page and no total": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([lockup(s(1), "One - Row", "Chan", "3:00"), more("tok-s")]), "tok-s": next([]) } },
  "a stated zero with an unknown entry": { code: "yt_unreadable", pages: { ["VL" + SAFE]: zeroWith([{ somethingNewViewModel: { title: { content: "Two - Row" } } }]) } },
  "a stated zero with a notice to sign in": { code: "yt_unreadable", pages: { ["VL" + SAFE]: zeroWith([{ messageRenderer: { text: { simpleText: "Sign in to see the videos of this playlist" } } }]) } },
  "a stated zero, an empty list and an alert to sign in": { code: "yt_unreadable", pages: { ["VL" + SAFE]: (() => {
    const body = page1([], { total: 0 });
    body.alerts = [{ alertRenderer: { type: "INFO", text: { runs: [{ text: "Sign in to confirm your age" }] } } }];
    return body; })() } },
  "a stated zero beside only a continuation (today's layout)": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([more("tok-s")], { total: 0 }), "tok-s": next(safeRows()) } },
  "a stated zero beside only a continuation (older layout)": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([moreOld("tok-s")], { total: 0, old: true }), "tok-s": next(safeRows()) } },
  "a middle page with only a continuation and no total": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([lockup(s(1), "One - Row", "Chan", "3:00"), more("tok-s")]),
    "tok-s": next([more("tok-s3")]), "tok-s3": next([lockup(s(3), "Three - Row", "Chan", "3:30")]) } },
  "a stated zero, an empty list and a notice about hidden videos in the section's header": { code: "yt_unreadable", pages: { ["VL" + SAFE]: (() => {
    const body = zeroWith([]);
    body.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.sectionListRenderer.contents[0].itemSectionRenderer.header =
      { itemSectionHeaderRenderer: { title: { simpleText: "3 unavailable videos are hidden" } } };
    return body; })() } },
  "a page that says in every way it is empty, over a playlist with rows": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([], { total: 0 }) } },
  "a lockup without its content type": { code: "yt_unreadable", pages: { ["VL" + SAFE]: (() => {
    const two = lockup(s(2), "Two - Row", "Chan", "3:20");
    delete two.lockupViewModel.contentType;
    return page1([lockup(s(1), "One - Row", "Chan", "3:00"), two, lockup(s(3), "Three - Row", "Chan", "3:30")], { total: 3 }); })() } },
  "a lockup of an unknown content type": { code: "yt_unreadable", pages: { ["VL" + SAFE]: page1([lockup(s(1), "One - Row", "Chan", "3:00"),
    lockup(s(2), "Two - Row", "Chan", "3:20", "SOMETHING_NEW"), lockup(s(3), "Three - Row", "Chan", "3:30")], { total: 3 }) } },
};
for (const [name, { code: want, pages, timeout }] of Object.entries(unproven))
  test(`${name}: the read fails (${want}) and the stored playlist and its pins stay byte-identical, after a reload too`, async () => {
    const before = stored();
    assert.strictEqual(core.STATE.assigned["youtube:" + s(2)], PINNED(), "set up by the tests before");
    serveBy(pages);
    if (timeout) yt.setTimeoutMs(timeout);
    try {
      assert.strictEqual(await code(core.fetchPlaylist(safeLib())), want);
      assert.strictEqual(stored(), before, "in memory");
      reopen();
      assert.strictEqual(stored(), before, "after the state is opened again");
    } finally { yt.setTimeoutMs(null); yt.setFetch(null); }
  });

test("the same playlist read completely again: a video that left goes, the pin stays", async () => {
  serveBy({ ["VL" + SAFE]: page1(safeRows(), { total: 2 }) });
  try {
    await core.fetchPlaylist(safeLib());
    reopen();
    assert.deepStrictEqual(safeLib().playlist.tracks.map((t) => t.id), [1, 2].map((i) => "youtube:" + s(i)));
    assert.strictEqual(core.STATE.assigned["youtube:" + s(2)], PINNED());
  } finally { yt.setFetch(null); }
});

// ---------------- any number of sources ----------------

test("the registry takes more sources: a link of its host that is no playlist, a source that isn't ready, and one this version doesn't know", async () => {
  const host = (u) => { try { return new URL(u).hostname; } catch { return ""; } };
  sources.SOURCES.fake = {
    id: "fake",
    recognise: (u) => host(u) === "fake.test" && /^\/p\/\w+$/.test(new URL(u).pathname) ? { key: "fake:" + new URL(u).pathname.slice(3), url: u } : null,
    isLink: (u) => host(u) === "fake.test",
    ready() { throw core.appError("fk_sign_in", "sign in first"); },
    linkOk: () => false,
    read: async () => { throw new Error("must not be read"); },
  };
  try {
    assert.strictEqual(sources.sourceOf({}).id, "soundcloud");
    assert.strictEqual(sources.sourceOf({ source: "youtube" }).id, "youtube");
    assert.strictEqual(sources.sourceOf({ source: "fake" }).id, "fake");
    assert.strictEqual(sources.sourceOf({ source: "toString" }), undefined, "inherited names are no sources");
    assert.strictEqual(sources.sourceOf({ source: "from-the-future" }), undefined);
    assert.strictEqual(sources.recogniseOther("https://fake.test/p/abc").key, "fake:abc");
    assert.strictEqual(sources.recogniseOther("https://soundcloud.com/a/sets/b"), null);
    assert.strictEqual(sources.otherLinkSource("https://fake.test/anything").id, "fake");
    assert.strictEqual(sources.otherLinkSource("https://soundcloud.com/a/sets/b"), null);
    const before = JSON.stringify([core.STATE.libraries.map((l) => l.id), core.STATE.collection]);
    const dir = fs.mkdtempSync(path.join(tmp, "folder-"));
    // not ready: nothing changes, not even the folder that came along
    assert.strictEqual(await code(core.libraryOp({ op: "add", url: "https://fake.test/p/abc", dir })), "fk_sign_in");
    // a link of its host that is no playlist
    assert.strictEqual(await code(core.libraryOp({ op: "add", url: "https://fake.test/album/1", dir })), "url_not_full");
    assert.strictEqual(JSON.stringify([core.STATE.libraries.map((l) => l.id), core.STATE.collection]), before);
    // a link replaces only a link of the same source
    const yl = core.STATE.libraries.find((l) => l.source === "youtube");
    assert.ok(yl, "a YouTube playlist from the tests above");
    assert.strictEqual(await code(core.libraryOp({ op: "set_url", id: yl.id, url: "https://fake.test/p/abc" })), "link_other_source");
    assert.strictEqual(await code(core.libraryOp({ op: "set_url", id: yl.id, url: "https://fake.test/album/1" })), "url_not_full");
    // a library of a source this version doesn't know is not read and its link is not replaced
    const odd = { id: "odd", uid: "odd-uid-0000000", dir: "", url: "https://example.test/x", playlist: null, source: "from-the-future" };
    core.STATE.libraries.push(odd);
    try {
      assert.strictEqual(await code(core.fetchPlaylist(odd)), "bad_request");
      assert.strictEqual(await code(core.libraryOp({ op: "set_url", id: "odd", url: "https://fake.test/p/abc" })), "link_other_source");
      assert.strictEqual(await code(core.libraryOp({ op: "set_url", id: "odd", url: "https://soundcloud.com/a/sets/b" })), "link_other_source");
    } finally { core.STATE.libraries.splice(core.STATE.libraries.indexOf(odd), 1); }
  } finally { delete sources.SOURCES.fake; }
});

(async () => {
  for (const run of pending) await run();
  assert.strictEqual(netCalls, 0, "the global fetch was never called");
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
