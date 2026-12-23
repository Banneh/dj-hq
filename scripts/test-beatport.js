/* Offline checks of the Beatport links from MusicBrainz (src/beatport.ts).
 *
 *   npm run test:beatport
 *
 * Every test has a fresh state in a temp folder and made-up tracks; globalThis.fetch is a stand-in
 * that answers made-up MusicBrainz JSON, and any request to another host fails the test. Nothing is
 * ever sent to MusicBrainz or Beatport. */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const core = require("../dist/core");
const beatport = require("../dist/beatport");
const linksearch = require("../dist/linksearch");
const lookups = require("../dist/lookups");

let failed = 0, passed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try {
      fresh();
      await fn();
      assert.deepStrictEqual(strays, [], "a request to a host other than MusicBrainz");
      passed++; console.log("ok   " + name);
    } catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  });
}

// ---------------- the stand-in for MusicBrainz ----------------

/** what it knows: the search's recordings, and the web addresses of a recording or release */
let MB, asked, strays;
globalThis.fetch = async (input, opts = {}) => {
  const u = new URL(String(input));
  if (u.protocol !== "https:" || u.hostname !== "musicbrainz.org") { strays.push(u.href); throw new Error("not MusicBrainz"); }
  const what = u.pathname.replace("/ws/2/", "");
  asked.push({ what, query: u.searchParams.get("query"), url: u, agent: opts.headers && opts.headers["User-Agent"], at: performance.now() });
  if (MB.onAsk) MB.onAsk();
  if (MB.offline) throw new TypeError("fetch failed");
  if (MB.trouble > 0) { MB.trouble--; return new Response("busy", { status: 503, headers: MB.after ? { "Retry-After": MB.after } : {} }); }
  if (MB.status) return new Response("slow down", { status: MB.status });
  if (MB.body !== undefined) return new Response(MB.body, { status: 200 });
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "Content-Type": "application/json" } });
  if (what === "recording") return json({ recordings: MB.recordings });
  assert.strictEqual(u.searchParams.get("inc"), "url-rels");
  return json({ relations: (MB.rels[what] || []).map((resource) => (typeof resource === "string" ? { type: "purchase for download", url: { resource } } : resource)) });
};

const RELEASE = "https://www.beatport.com/release/paper-tides/4000001";
const TRACK = "https://www.beatport.com/track/paper-tides/18000001";
const recording = (extra = {}) => ({ id: "rec-1", score: 100, title: "Paper Tides", length: 240000,
  "artist-credit": [{ name: "Neon Harbor" }], releases: [{ id: "rel-1", title: "Paper Tides EP" }], ...extra });

// ---------------- a playlist of made-up tracks ----------------

let tmp;
/** days the tests have moved the clock on (for the time until a track is looked up again) */
let later = 0;
const now = Date.now.bind(Date);
Date.now = () => now() + later * 24 * 3600 * 1000;
const track = (id, title, extra = {}) => ({ ...core.trackFromApi({ id, title, duration: 240000,
  permalink_url: "https://soundcloud.com/lowtidesounds/t" + id, user: { username: "Low Tide Sounds" } }, id), ...extra });
const playlist = (...tracks) => {
  core.STATE.libraries = [{ id: "lib1", dir: "", url: "https://soundcloud.com/lowtidesounds/sets/test", playlist: { title: "Test", url: "", tracks } }];
};
/** a new data folder with its own (empty) downloads folder, one missing track, MusicBrainz knowing its release */
function fresh() {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-beatport-"));
  core.init(tmp, false);
  core.STATE.inbox_dir = path.join(tmp, "downloads");
  fs.mkdirSync(core.STATE.inbox_dir);
  playlist(track(1, "Neon Harbor - Paper Tides"));
  MB = { recordings: [recording()], rels: { "release/rel-1": [RELEASE] } };
  asked = []; strays = []; later = 0;
  Object.assign(beatport.RUN, { running: false, done: 0, total: 0, found: 0, error: "", paused_until: 0 });
  beatport.setBeatportGap(0, [0, 0, 0]);
}

const run = async () => {
  await beatport.start();
  while (beatport.RUN.running) await new Promise((r) => setTimeout(r, 5));
  return beatport.RUN;
};
const rowOf = async (id = 1) => (await core.buildView()).tracks.find((r) => r.id === String(id));
const buy = async (id = 1) => (await rowOf(id)).links.filter((l) => l.kind === "buy");
const file = () => path.join(tmp, "beatport-lookups.json");
const saved = () => (fs.existsSync(file()) ? JSON.parse(fs.readFileSync(file(), "utf8")).t : {});
const wanted = async () => (await core.bandcampWanted("1"))[0];
// ---------------- tests ----------------

test("only a Beatport track or release address is taken, in its canonical form", () => {
  assert.strictEqual(beatport.beatportUrl("http://beatport.com/de/track/paper-tides/18000001?a=1#b"), TRACK);
  assert.strictEqual(beatport.beatportUrl(RELEASE + "/"), RELEASE);
  for (const no of ["https://beatport.com.example.org/track/x/1", "https://notbeatport.com/track/x/1", "https://api.beatport.com/track/x/1",
    "https://www.beatport.com/label/x/1", "https://www.beatport.com/track/x/abc", "https://www.beatport.com/track/x/1/more", "ftp://beatport.com/track/x/1", "", null])
    assert.strictEqual(beatport.beatportUrl(no), "", String(no));
});

test("a release's Beatport page becomes the missing track's Buy link", async () => {
  const r = await run();
  assert.deepStrictEqual([r.done, r.total, r.found, r.error], [1, 1, 1, ""]);
  assert.deepStrictEqual(asked.map((a) => a.what), ["recording", "recording/rec-1", "release/rel-1"]);
  assert.strictEqual(asked[0].query, 'recording:"Paper Tides" AND artist:"Neon Harbor"');
  assert.strictEqual(asked[0].url.searchParams.get("limit"), "5");
  assert.ok(asked.every((a) => a.agent === "DJ-HQ (https://github.com/Banneh/dj-hq)"));
  assert.deepStrictEqual((await rowOf()).links[0], { url: RELEASE, kind: "buy", label: "Buy", title: "Paper Tides EP",
    host: "beatport.com", fmt: null, found: true, src: "beatport" });
  assert.strictEqual(saved()["1"].url, RELEASE);
  assert.strictEqual(saved()["1"].sig, "Neon Harbor\tPaper Tides");
  // the link is on the row only: not one of the track's links
  assert.deepStrictEqual(core.linksOf("1"), []);
  assert.strictEqual(core.knownLink("1", RELEASE), null);
  // found: not looked up again
  asked = [];
  assert.strictEqual((await run()).total, 0);
  assert.deepStrictEqual(asked, []);
});

test("the recording's own Beatport page wins over its release's", async () => {
  MB.rels["recording/rec-1"] = [TRACK];
  await run();
  assert.deepStrictEqual((await buy()).map((l) => [l.url, l.title]), [[TRACK, "Paper Tides"]]);
  assert.deepStrictEqual(asked.map((a) => a.what), ["recording", "recording/rec-1"]);
});

test("a recording of another length is not the track", async () => {
  MB.recordings = [recording({ length: 420000 })];
  assert.strictEqual((await run()).found, 0);
  assert.deepStrictEqual(asked.map((a) => a.what), ["recording"]);
  assert.deepStrictEqual(await buy(), []);
});

test("a recording without a length passes", async () => {
  MB.recordings = [recording({ length: null })];
  assert.strictEqual((await run()).found, 1);
});

test("a remix is not the original, and the original is not the remix", async () => {
  MB.recordings = [recording({ title: "Paper Tides (Glass Fox Remix)" })];
  assert.strictEqual((await run()).found, 0);
  playlist(track(2, "Neon Harbor - Paper Tides (Glass Fox Remix)"));
  MB.recordings = [recording()];
  assert.strictEqual((await run()).found, 0);
  assert.deepStrictEqual(await buy(2), []);
});

test("another artist's track of the same name is not offered", async () => {
  MB.recordings = [recording({ "artist-credit": [{ name: "Someone Else" }] })];
  assert.strictEqual((await run()).found, 0);
  assert.deepStrictEqual(asked.map((a) => a.what), ["recording"]);
});

test("at most two recordings and three releases of each are opened, each once", async () => {
  const releases = ["rel-1", "rel-2", "rel-3", "rel-4"].map((id) => ({ id, title: id }));
  MB.recordings = [recording({ releases }), recording({ id: "rec-2", releases }), recording({ id: "rec-3" })];
  MB.rels = {};
  await run();
  assert.deepStrictEqual(asked.map((a) => a.what), ["recording", "recording/rec-1", "release/rel-1", "release/rel-2", "release/rel-3", "recording/rec-2"]);
});

test("another shop's relation, a look-alike host, a label page and another kind of relation give nothing", async () => {
  MB.rels["release/rel-1"] = [
    "https://neonharbor.bandcamp.com/album/paper-tides",
    "https://beatport.com.example.org/release/paper-tides/4000001",
    "https://notbeatport.com/release/paper-tides/4000001",
    "https://www.beatport.com/label/low-tide/12",
    { type: "free streaming", url: { resource: RELEASE } },
  ];
  assert.strictEqual((await run()).found, 0);
  assert.deepStrictEqual(await buy(), []);
  assert.ok(saved()["1"] && !saved()["1"].url, "recorded as not found");
});

test("quotes and backslashes in a name are escaped in the query; brackets and guests are left out", async () => {
  playlist(track(1, 'Neon Harbor - The "Long" Way \\ Home (Extended Mix) feat. Mira Vale'));
  MB.recordings = [];
  await run();
  assert.strictEqual(asked[0].query, 'recording:"The \\"Long\\" Way \\\\ Home" AND artist:"Neon Harbor"');
});

test("no request for a track without an artist or a title", async () => {
  const w = await wanted();
  assert.strictEqual(await beatport.find({ ...w, artist: "" }), null);
  assert.strictEqual(await beatport.find({ ...w, title: "(Intro)" }), null);
  assert.deepStrictEqual(asked, []);
});

for (const [what, answer, sent, mins] of [["a 503", { status: 503 }, 4, 10], ["a 429", { status: 429 }, 4, 10], ["a 403", { status: 403 }, 1, 60],
  ["a page instead of data", { body: "<html>" }, 4, 10], ["no connection", { offline: true }, 4, 10]]) {
  test(`${what} that stays is asked ${sent} time(s), ends the run, pauses it for ${mins} minutes and records nothing`, async () => {
    playlist(track(1, "Neon Harbor - Paper Tides"), track(2, "Neon Harbor - Salt Lines"));
    Object.assign(MB, answer);
    const r = await run();
    assert.ok(r.error);
    assert.deepStrictEqual([r.done, r.found, asked.length], [0, 0, sent]);
    const pause = (r.paused_until - Date.now()) / 60000;
    assert.ok(pause > mins - 1 && pause <= mins, String(pause));
    assert.deepStrictEqual(saved(), {});
    asked = [];
    await beatport.start();
    assert.deepStrictEqual([beatport.RUN.running, asked.length], [false, 0], "paused");
  });
}

test("MusicBrainz busy for a moment: the request is sent again and the run goes on to the end", async () => {
  playlist(track(1, "Neon Harbor - Paper Tides"), track(2, "Neon Harbor - Salt Lines"));
  MB.trouble = 3;
  const r = await run();
  assert.deepStrictEqual([r.done, r.total, r.found, r.error, r.paused_until], [2, 2, 1, "", 0]);
  assert.strictEqual(new Set(asked.slice(0, 4).map((a) => a.url.href)).size, 1, "the same request, four times");
  assert.notStrictEqual(asked[4].url.href, asked[3].url.href);
});

test("a request waits before it is sent again, as long as Retry-After asks when that is longer", async () => {
  beatport.setBeatportGap(0, [100, 100, 100]);
  Object.assign(MB, { trouble: 1 });
  await run();
  apart(1);
  fresh();
  beatport.setBeatportGap(0, [0, 0, 0]);
  Object.assign(MB, { trouble: 1, after: "1" });
  await run();
  assert.ok(asked[1].at - asked[0].at >= 900, String(asked[1].at - asked[0].at));
});

test("switched off while a request waits: the run ends with no error and no pause", async () => {
  MB.status = 503;
  MB.onAsk = () => { core.STATE.settings = { bandcamp: false }; };
  const r = await run();
  assert.deepStrictEqual([asked.length, r.error, r.paused_until, r.done], [1, "", 0, 0]);
});

test("not found: looked up again only after bandcamp_days, never with 0, and at once under another name", async () => {
  MB.recordings = [];
  assert.strictEqual((await run()).total, 1);
  assert.strictEqual((await run()).total, 0);
  later += 13;
  assert.strictEqual((await run()).total, 0);
  later += 2;
  core.STATE.settings = { bandcamp_days: 0 };
  assert.strictEqual((await run()).total, 0);
  core.STATE.settings = {};
  assert.strictEqual((await run()).total, 1);
  playlist(track(1, "Neon Harbor - Paper Tides Again"));
  assert.strictEqual((await run()).total, 1);
});

test("with the Bandcamp switch off nothing is asked", async () => {
  core.STATE.settings = { bandcamp: false };
  await run();
  assert.deepStrictEqual(asked, []);
});

test("a run takes at most 100 tracks, the rest wait for the next one", async () => {
  const tracks = Array.from({ length: 103 }, (_, i) => track(i + 1, `Neon Harbor - Number ${i + 1}`));
  playlist(...tracks);
  MB.recordings = [];
  assert.strictEqual((await run()).total, 100);
  assert.strictEqual((await run()).total, 3);
});

test("a rejected page is gone and never offered again; another one is", async () => {
  await run();
  const view = await beatport.reject(1);
  assert.deepStrictEqual(view.tracks[0].links, []);
  assert.deepStrictEqual(saved()["1"].no, [RELEASE]);
  assert.ok(!saved()["1"].url);
  later += 15;
  assert.deepStrictEqual([(await run()).total, beatport.RUN.found], [1, 0]);
  assert.deepStrictEqual(await buy(), []);
  assert.deepStrictEqual(saved()["1"].no, [RELEASE]);
  MB.rels["release/rel-1"] = [RELEASE, TRACK];
  later += 15;
  assert.strictEqual((await run()).found, 1);
  assert.deepStrictEqual((await buy()).map((l) => l.url), [TRACK]);
  assert.deepStrictEqual(saved()["1"].no, [RELEASE]);
});

test("a lookup file that does not parse counts as empty", async () => {
  fs.writeFileSync(file(), "{ not json");
  assert.deepStrictEqual(await buy(), []);
  assert.strictEqual((await run()).found, 1);
  assert.strictEqual(saved()["1"].url, RELEASE);
});

test("the row of a track you have, or that has a Buy link, is unchanged", async () => {
  await run();
  await core.setOverride({ id: 1, status: "have" });
  assert.deepStrictEqual((await rowOf()).links, []);
  await core.setOverride({ id: 1, status: "auto" });
  assert.strictEqual((await buy()).length, 1);
  // the uploader added a shop link: that one is the row's Buy
  playlist(track(1, "Neon Harbor - Paper Tides", { buy_url: "https://neonharbor.bandcamp.com/track/paper-tides", buy_title: "Buy" }));
  assert.deepStrictEqual((await rowOf()).links, core.linksOf("1"));
});

test("a smart link as Buy keeps the row as it is and is not counted as found", async () => {
  playlist(track(1, "Neon Harbor - Paper Tides", { buy_url: "https://lnk.to/papertides", buy_title: "Buy" }));
  const r = await run();
  assert.deepStrictEqual([r.done, r.found], [1, 0]);
  assert.deepStrictEqual((await rowOf()).links.map((l) => l.url), ["https://lnk.to/papertides"]);
});

test("a found link changes nothing for the Bandcamp search", async () => {
  const before = await core.bandcampWanted();
  await run();
  assert.strictEqual((await buy()).length, 1);
  assert.deepStrictEqual(await core.bandcampWanted(), before);
  assert.strictEqual(before[0].prio, 0);
});

test("the link search's own copy of a row has the Beatport page too, until it is rejected; a suggestion waits while the row has it", async () => {
  // a run of the link search that found a free link for the track and a near miss
  linksearch.RUN.links = { 1: [] };
  lookups.setSeen(1, "bandcamp", [{ src: "bandcamp", url: "https://x.bandcamp.com/track/paper-tide", title: "Paper Tide", by: "X", dur: 240,
    link: { url: "https://x.bandcamp.com/track/paper-tide", kind: "buy", title: "Paper Tide" }, why: "name", score: 0.7 }]);
  linksearch.RUN.proposals = { 1: [] };
  try {
    linksearch.refresh(1);
    assert.strictEqual(linksearch.RUN.proposals[1].length, 1);
    await run();
    const row = await rowOf();
    assert.strictEqual(row.links[0].src, "beatport");
    assert.deepStrictEqual([linksearch.RUN.links[1], linksearch.RUN.proposals[1], row.proposals], [row.links, [], undefined]);
    const v = await beatport.reject(1), after = v.tracks.find((r) => r.id === "1");
    assert.deepStrictEqual([linksearch.RUN.links[1], after.links, linksearch.RUN.proposals[1].length, after.proposals.length], [[], [], 1, 1]);
  } finally { Object.assign(linksearch.RUN, { links: {}, proposals: {} }); }
});

test("a \"not available\" mark has the same signature with and without a found link", async () => {
  await core.setOverride({ id: 1, status: "na" });
  const sig = core.STATE.na["1"].sig;
  await run();
  const row = await rowOf();
  assert.deepStrictEqual([row.na, row.links.length], [true, 1], "the mark stays when the link turns up");
  delete core.STATE.na["1"];
  await core.setOverride({ id: 1, status: "na" });
  assert.strictEqual(core.STATE.na["1"].sig, sig);
});

// timers may be coarse (steps of about 16 ms on Windows): a gap of 100 ms counts from 80
const apart = (i) => assert.ok(asked[i].at - asked[i - 1].at >= 80, `gap before request ${i + 1}: ${asked[i].at - asked[i - 1].at}`);

test("requests are at least the gap apart", async () => {
  beatport.setBeatportGap(100);
  await run();
  assert.strictEqual(asked.length, 3);
  apart(1);
  apart(2);
});

test("a request held up by a busy app does not shorten the gap before the next one", async () => {
  beatport.setBeatportGap(100);
  // after the first request the event loop is blocked well past the time planned for the second
  MB.onAsk = () => {
    if (asked.length === 1) setTimeout(() => { for (const until = performance.now() + 250; performance.now() < until;); }, 20);
  };
  await run();
  assert.strictEqual(asked.length, 3);
  assert.ok(asked[1].at - asked[0].at >= 250, "the second request was held up");
  apart(2);
});

(async () => {
  for (const t of pending) await t();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
