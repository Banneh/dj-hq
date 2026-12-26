/* Offline checks of the link searches: what src/lookups.ts keeps and how it reaches a row, how a
 * Bandcamp or a SoundCloud search ends in a sure link or a suggestion, and the background run.
 *
 *   npm run test:lookups
 *
 * The state is a fresh one in a temp folder and nothing is fetched: globalThis.fetch is a stand-in that
 * answers from a made-up Bandcamp and SoundCloud (and refuses anything else), and the SoundCloud
 * client_id is "test". */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const core = require("../dist/core");
const lookups = require("../dist/lookups");
const bandcamp = require("../dist/bandcamp");
const scfind = require("../dist/scfind");
const linksearch = require("../dist/linksearch");

let failed = 0, passed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  });
}

const tmps = [];
/** a state of its own: a data folder, an empty downloads folder, one playlist with `tracks` */
function reset(tracks = []) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-lookups-"));
  tmps.push(tmp);
  core.init(tmp, false);
  core.STATE.inbox_dir = path.join(tmp, "downloads");
  fs.mkdirSync(core.STATE.inbox_dir);
  core.STATE.client_id = "test";
  core.STATE.libraries = [{ id: "lib1", dir: "", url: "https://soundcloud.com/tester/sets/test", playlist: { title: "Test", url: "", tracks } }];
  return tmp;
}
/** a playlist track as SoundCloud gives it */
const track = (id, title, extra = {}) => core.trackFromApi({
  id, title, full_duration: 300000, permalink_url: `https://soundcloud.com/uploader/t${id}`,
  user: { username: "uploader" }, ...extra,
}, 0);
const row = async (id) => (await core.buildView()).tracks.find((r) => r.id === String(id));

const SC_PAGE = "https://soundcloud.com/velour/glass-lanterns";
const FREE_GATE = "https://hypeddit.com/velour/glass-lanterns";
const SHOP = "https://velour.bandcamp.com/track/glass-lanterns";
const proposal = (extra = {}) => ({ src: "soundcloud", url: SC_PAGE, title: "Glass Lanterns", by: "Velour", dur: 301,
  link: { url: FREE_GATE, kind: "free", title: "Free DL" }, why: "uploader", score: 0.8, ...extra });

// ---------------- the store ----------------

test("a link the SoundCloud search found only fills a gap, and can be fetched", async () => {
  reset([track(1, "Velour - Glass Lanterns")]);
  assert.deepStrictEqual((await row("1")).links, []);
  lookups.setLooked("1", { at: 5, sig: "x", link: { url: FREE_GATE, kind: "free", title: "Free DL" }, page: SC_PAGE });
  const r = await row("1");
  assert.deepStrictEqual(r.links.map((l) => [l.url, l.kind, l.found, l.src, l.pick]), [[FREE_GATE, "free", true, "soundcloud", SC_PAGE]]);
  assert.strictEqual(r.sc_at, 5);
  assert.strictEqual(core.knownLink("1", FREE_GATE).link.url, FREE_GATE);
  assert.strictEqual(core.knownLink("", FREE_GATE).id, "1");
  assert.deepStrictEqual(core.linksOf("1").map((l) => l.url), [FREE_GATE]);
  assert.deepStrictEqual(core.trackLinks(core.STATE.libraries[0].playlist.tracks[0]), [], "never part of trackLinks");
  assert.deepStrictEqual(core.trackFreeUrls(core.STATE.libraries[0].playlist.tracks[0]), []);
  // the uploader's own free link stays; the found one adds nothing
  core.STATE.libraries[0].playlist.tracks = [track(1, "Velour - Glass Lanterns", { purchase_url: "https://hypeddit.com/own/gate", purchase_title: "Free DL" })];
  assert.deepStrictEqual((await row("1")).links.map((l) => l.url), ["https://hypeddit.com/own/gate"]);
});

test("marking a track not available stores the same signature with a found link and without one", async () => {
  reset([track(1, "Velour - Glass Lanterns")]);
  await core.setOverride({ id: "1", status: "na" });
  const without = core.STATE.na["1"].sig;
  await core.setOverride({ id: "1", status: null });
  lookups.setLooked("1", { at: 5, sig: "x", link: { url: FREE_GATE, kind: "free", title: "Free DL" }, page: SC_PAGE });
  await core.setOverride({ id: "1", status: "na" });
  assert.strictEqual(core.STATE.na["1"].sig, without);
  const r = await row("1");
  assert.strictEqual(r.na, true, "the found link does not end the mark");
});

test("Use this link, then taken back, gives the view there was before; a refused page never returns", async () => {
  reset([track(1, "Velour - Glass Lanterns")]);
  lookups.setSeen("1", "soundcloud", [proposal()]);
  const before = await row("1");
  assert.deepStrictEqual(before.proposals.map((p) => p.url), [SC_PAGE]);
  assert.strictEqual(lookups.say("1", SC_PAGE, "yes"), null);
  const used = await row("1");
  assert.deepStrictEqual(used.links.map((l) => [l.url, l.src, l.pick]), [[FREE_GATE, "soundcloud", SC_PAGE]]);
  assert.strictEqual(used.proposals, undefined);
  assert.strictEqual(lookups.say("1", SC_PAGE, "yes"), "yes", "said already: nothing changes");
  assert.strictEqual(lookups.say("1", SC_PAGE, null), "yes");
  assert.deepStrictEqual(await row("1"), before);
  assert.strictEqual(lookups.say("1", SC_PAGE, "no"), null);
  assert.strictEqual((await row("1")).proposals, undefined);
  assert.ok(core.bandcampNo("1", SC_PAGE));
  lookups.setSeen("1", "soundcloud", [proposal()]);
  assert.strictEqual((await row("1")).proposals, undefined, "found again, still not offered");
  assert.strictEqual(lookups.say("1", SC_PAGE, null), "no");
  assert.strictEqual((await row("1")).proposals.length, 1);
});

test("a link taken and then refused can be taken back: the link returns", async () => {
  reset([track(1, "Velour - Glass Lanterns")]);
  lookups.setSeen("1", "bandcamp", [proposal({ src: "bandcamp", url: SHOP, link: { url: SHOP, kind: "buy", title: "Glass Lanterns" } })]);
  lookups.say("1", SHOP, "yes");
  assert.deepStrictEqual((await row("1")).links.map((l) => [l.kind, l.src, l.pick]), [["buy", "bandcamp", SHOP]]);
  lookups.setSeen("1", "bandcamp", []);   // a later search no longer has it
  assert.strictEqual(lookups.say("1", SHOP, "no"), "yes");
  assert.deepStrictEqual((await row("1")).links, []);
  assert.strictEqual(lookups.say("1", SHOP, "yes"), "no");
  assert.deepStrictEqual((await row("1")).links.map((l) => l.url), [SHOP]);
});

test("suggestions: three per source, https pages only, none for a track that has a Buy link, no Use for a kind it has", async () => {
  reset([track(1, "Velour - Glass Lanterns")]);
  lookups.setSeen("1", "soundcloud", [0.6, 0.9, 0.7, 0.8].map((score) => proposal({ url: SC_PAGE + "-" + score, score }))
    .concat(proposal({ url: "http://soundcloud.com/plain/http", score: 1 })));
  assert.deepStrictEqual((await row("1")).proposals.map((p) => p.score), [0.9, 0.7, 0.8], "the best three, in the order given");
  assert.throws(() => (lookups.setSeen("1", "soundcloud", [proposal({ link: undefined })]), lookups.say("1", SC_PAGE, "yes")), { code: "bad_request" });
  lookups.setSeen("1", "soundcloud", [proposal()]);
  core.STATE.libraries[0].playlist.tracks = [track(1, "Velour - Glass Lanterns", { purchase_url: "https://hypeddit.com/own/gate", purchase_title: "Free DL" })];
  assert.strictEqual((await row("1")).proposals, undefined, "the track has a Free DL already: the suggestion would add nothing, so none is shown");
  core.STATE.libraries[0].playlist.tracks = [track(1, "Velour - Glass Lanterns", { purchase_url: SHOP, purchase_title: "Buy" })];
  assert.strictEqual((await row("1")).proposals, undefined);
});

test("a suggestion stored without a link is neither shown nor counted", async () => {
  const OTHER = "https://soundcloud.com/other/glass-lanterns";
  reset([track(1, "Velour - Glass Lanterns"), track(2, "Velour - Tidewater")]);
  lookups.setSeen("1", "soundcloud", [proposal({ url: OTHER, link: undefined, score: 0.95 }), proposal()]);
  lookups.setSeen("1", "bandcamp", [proposal({ src: "bandcamp", url: SHOP, link: undefined, embed: 7, score: 0.9 })]);
  lookups.setSeen("2", "soundcloud", [proposal({ url: OTHER, link: undefined })]);
  assert.strictEqual(lookups.proposals("2").length, 1, "stored, as an older search left it");
  const v = await core.buildView();
  assert.deepStrictEqual(v.tracks.find((r) => r.id === "1").proposals.map((p) => p.url), [SC_PAGE], "only the one with a link");
  assert.strictEqual(v.tracks.find((r) => r.id === "2").proposals, undefined, "a track with only such ones drops out");
  assert.deepStrictEqual(v.tracks.filter((r) => r.proposals && r.proposals.length).map((r) => r.id), ["1"], "what the page and its counts read");
  assert.deepStrictEqual(core.rowProposals("2", false, false, []), []);
  // the run's own copy and a lookup from the menu count the same
  assert.strictEqual(core.rowProposals("1", false, false, []).length, 1);
  scWorld([]);
  world([]);
  assert.deepStrictEqual(await linksearch.findOne("2"), { found: false, proposals: 0 });
});

test("a link-lookups.json that does not parse counts as empty", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-lookups-broken-"));
  tmps.push(tmp);
  fs.writeFileSync(path.join(tmp, "link-lookups.json"), "{ not json");
  core.init(tmp, false);
  assert.strictEqual(lookups.looked("1"), undefined);
  assert.deepStrictEqual(lookups.proposals("1"), []);
  lookups.setLooked("1", { at: 1, sig: "s" });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(tmp, "link-lookups.json"), "utf8")).looked, { 1: { at: 1, sig: "s" } });
});

// ---------------- stand-ins for the sites ----------------

const fold = (s) => String(s).toLowerCase().replace(/ł/g, "l").normalize("NFKD").replace(/\p{M}+/gu, "");
const wordsOf = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const hasAll = (hay, q) => { const h = new Set(wordsOf(hay)); return wordsOf(q).every((w) => h.has(w)); };
const answer = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null },
  text: async () => typeof body === "string" ? body : JSON.stringify(body) });

/** the made-up Bandcamp: pages {id, name, host, label?, tracks: [{id, title, artist?, dur?, buy?}]};
 *  `refuse`: the status every request gets instead */
const BC = { pages: [], refuse: 0, calls: 0 };
const bcPage = (id) => BC.pages.find((p) => p.id === id);
function bandcampAnswer(u, init) {
  BC.calls++;
  if (BC.refuse) return answer("", BC.refuse);
  if (u.pathname.endsWith("autocomplete_elastic")) {
    const { search_text, search_filter } = JSON.parse(init.body);
    const results = search_filter === "b"
      ? BC.pages.filter((p) => hasAll(p.name, search_text)).map((p) => ({ type: "b", id: p.id, name: p.name }))
      : BC.pages.flatMap((p) => p.tracks.filter((t) => hasAll(`${p.name} ${t.artist || ""} ${t.title}`, search_text))
          .map((t) => ({ type: "t", id: t.id, name: t.title, band_name: p.name, band_id: p.id })));
    return answer({ auto: { results } });
  }
  if (u.pathname.endsWith("band_details")) {
    const p = bcPage(JSON.parse(init.body).band_id);
    return answer({ name: p.name, discography: p.tracks.map((t) => ({ item_id: t.id, item_type: "track", title: t.title, artist_name: t.artist || p.name, band_id: p.id })) });
  }
  if (u.pathname.endsWith("tralbum_details")) {
    const p = bcPage(Number(u.searchParams.get("band_id"))), t = p.tracks.find((x) => x.id === Number(u.searchParams.get("tralbum_id")));
    return answer({ bandcamp_url: `https://${p.host}/track/${t.id}`, title: t.title, band: { name: p.name },
      tracks: [{ duration: t.dur ?? 300 }], is_purchasable: t.buy !== false });
  }
  const p = BC.pages.find((x) => x.host === u.hostname);
  return answer(p ? `<div data-band="{&quot;id&quot;:${p.id},&quot;is_label&quot;:${!!p.label}}"></div>` : "");
}

/** the made-up SoundCloud: `uploads` as api-v2 gives a track, `info` what it says about the wanted ones,
 *  `refuse` the status every request gets instead */
const SC = { uploads: [], info: [], refuse: 0, calls: [] };
function soundcloudAnswer(u) {
  SC.calls.push(u.pathname);
  if (SC.refuse) return answer("", SC.refuse);
  if (u.pathname === "/search/tracks") {
    const q = u.searchParams.get("q");
    return answer({ collection: SC.uploads.filter((t) => hasAll(`${t.user.username} ${t.title}`, q)) });
  }
  if (u.pathname === "/tracks") return answer(u.searchParams.get("ids").split(",").map((id) => SC.info.find((t) => String(t.id) === id) || { id: Number(id) }));
  return answer({});
}
/** an upload on SoundCloud */
const upload = (id, user, title, extra = {}) => ({ id, kind: "track", title, full_duration: 300000,
  permalink_url: `https://soundcloud.com/${user.toLowerCase().replace(/\W+/g, "-")}/u${id}`, user: { username: user }, ...extra });
const BUY = (host) => ({ purchase_url: `https://${host}/track/lanterns`, purchase_title: "Buy" });
const GATE = { purchase_url: "https://hypeddit.com/x/lanterns", purchase_title: "Free Download" };

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "bandcamp.com" || u.hostname.endsWith(".bandcamp.com")) return bandcampAnswer(u, init);
  if (u.hostname === "api-v2.soundcloud.com") return soundcloudAnswer(u);
  throw new Error("a test must not reach " + u.hostname);
};
bandcamp.setGap(0);
scfind.setGap(0);
function world(pages, refuse = 0) { BC.pages = pages; BC.refuse = refuse; BC.calls = 0; bandcamp.forget(); }
function scWorld(uploads, { info = [], refuse = 0 } = {}) { Object.assign(SC, { uploads, info, refuse, calls: [] }); core.STATE.client_id = "test"; scfind.forget(); }

const wanted = (artist, title, extra = {}) => ({ id: "1", artist, title, names: [artist, "uploader"], dur: 300, prio: 0,
  profile: "", hosts: [], raw: title, sure: true, labels: [], ...extra });
const search = async (w) => { const maybe = []; const hit = await bandcamp.find(w, maybe); return { hit, maybe }; };

// ---------------- Bandcamp ----------------

test("Bandcamp: an unsure name is searched the wrong way round too", async () => {
  reset();
  const pages = [{ id: 10, name: "Velour", host: "velour.bandcamp.com", tracks: [{ id: 100, title: "Glass Lanterns" }] }];
  const w = wanted("Glass Lanterns", "Velour", { names: ["Glass Lanterns", "someone"] });
  world(pages);
  assert.strictEqual((await search(w)).hit, null, "a sure name is not turned round");
  world(pages);
  const r = await search({ ...w, sure: false });
  assert.strictEqual(r.hit.url, "https://velour.bandcamp.com/track/100");
  assert.deepStrictEqual(r.maybe, [], "no suggestions next to a sure hit");
});

test("Bandcamp: turned round, only the swapped name's page at a near length is sure", async () => {
  reset();
  const w = wanted("Fisher", "Losing It", { sure: false });
  const selfTitled = (dur) => [{ id: 16, name: "Fisher", host: "fisher.bandcamp.com", tracks: [{ id: 160, title: "Fisher", dur }] }];
  for (const [dur, why] of [[300, "name"], [500, "length"]]) {
    world(selfTitled(dur));
    const r = await search(w);
    assert.strictEqual(r.hit, null, "a track named like the artist is not the track, at " + dur + " s");
    assert.deepStrictEqual(r.maybe.map((p) => [p.url, p.why]), [["https://fisher.bandcamp.com/track/160", why]]);
  }
  world([{ id: 10, name: "Velour", host: "velour.bandcamp.com", tracks: [{ id: 100, title: "Glass Lanterns", dur: 500 }] }]);
  const swap = await search(wanted("Glass Lanterns", "Velour", { names: ["Glass Lanterns", "someone"], sure: false }));
  assert.strictEqual(swap.hit, null, "a real swap at another length is a near miss too");
  assert.deepStrictEqual(swap.maybe.map((p) => p.why), ["length"]);
});

test("Bandcamp: the second artist's page", async () => {
  reset();
  world([{ id: 11, name: "Marrow", host: "marrow.bandcamp.com", tracks: [{ id: 110, title: "Tidewater" }] }]);
  const w = wanted("Velour & Marrow", "Tidewater", { names: ["Velour", "Marrow", "Velour & Marrow"] });
  assert.ok(bandcamp.queries(w).includes("Marrow Tidewater"));
  assert.strictEqual((await search(w)).hit.url, "https://marrow.bandcamp.com/track/110");
});

test("Bandcamp: a label's page named in the title, and not a page that only has its name", async () => {
  reset();
  const pages = [{ id: 12, name: "Night Shift", host: "nightshift.bandcamp.com", label: true, tracks: [{ id: 120, title: "Tidewater", artist: "Velour" }] }];
  const w = wanted("Velour", "Tidewater", { raw: "Velour - Tidewater [Night Shift]", labels: ["Night Shift"] });
  world(pages);
  assert.strictEqual((await search(w)).hit.url, "https://nightshift.bandcamp.com/track/120");
  world([{ ...pages[0], label: false }]);
  assert.strictEqual((await search(w)).hit, null);
});

test("Bandcamp: the bracketed label comes from the SoundCloud title", async () => {
  reset([track(1, "Velour - Tidewater [Night Shift]"), track(2, "Velour - Tidewater [NS004]"), track(3, "Velour - Tidewater [Free Download]")]);
  const list = await core.bandcampWanted();
  const of = (id) => list.find((w) => w.id === String(id));
  assert.deepStrictEqual(of("1").labels, ["Night Shift"]);
  assert.deepStrictEqual(of("2").labels, []);
  assert.deepStrictEqual(of("3").labels, []);
  assert.strictEqual(of("1").raw, "Velour - Tidewater [Night Shift]");
});

test("Bandcamp: letters without an accent mark are the plain ones", async () => {
  reset();
  world([{ id: 13, name: "Lan", host: "lan.bandcamp.com", tracks: [{ id: 130, title: "Laki" }] }]);
  const w = wanted("Łan", "Łąki");
  assert.ok(bandcamp.queries(w).includes("lan laki"));
  assert.strictEqual((await search(w)).hit.url, "https://lan.bandcamp.com/track/130");
  assert.ok(bandcamp.sameTitle(w, "Laki"));
});

test("Bandcamp: queries are at most eight, each once, with the remixer and a long title's longest words", async () => {
  const w = wanted("Velour, Marrow & Sable", "Under The Quiet Northern Harbour Lights (Kestrel's Remix)");
  const q = bandcamp.queries(w);
  assert.strictEqual(bandcamp.remixerOf(w.title), "Kestrel");
  assert.strictEqual(bandcamp.remixerOf("Tidewater (Radio Edit)"), "");
  assert.ok(q.length <= 8);
  assert.strictEqual(new Set(q.map((x) => x.toLowerCase())).size, q.length);
  assert.ok(q.includes("Kestrel Under The Quiet Northern Harbour Lights"), q.join(" | "));
  const long = bandcamp.queries(wanted("Velour", "Under The Quiet Northern Harbour Lights"));
  assert.ok(long.includes("Velour Under Northern Harbour Lights"), long.join(" | "));
});

test("Bandcamp: a stranger's page is a suggestion, never a sure hit, and a refused one is gone", async () => {
  reset([track(1, "Ola Nowak - Glass Lanterns In The Fog")]);
  const pages = [{ id: 14, name: "Rip Station", host: "ripstation.bandcamp.com", tracks: [{ id: 140, title: "Glass Lanterns In The Fog" }] }];
  const w = wanted("Ola Nowak", "Glass Lanterns In The Fog");
  world(pages);
  const r = await search(w);
  assert.strictEqual(r.hit, null);
  assert.deepStrictEqual(r.maybe.map((p) => [p.src, p.url, p.embed, p.why, p.link && p.link.kind]),
    [["bandcamp", "https://ripstation.bandcamp.com/track/140", 140, "uploader", "buy"]]);
  lookups.say("1", r.maybe[0].url, "no");
  world(pages);
  assert.deepStrictEqual((await search(w)).maybe, []);
});

test("Bandcamp: another length and another version say so; nothing to buy means no suggestion", async () => {
  reset();
  const title = "Glass Lanterns In The Fog";
  world([{ id: 15, name: "Velour", host: "velour.bandcamp.com", tracks: [{ id: 150, title, dur: 900, buy: false }] }]);
  let r = await search(wanted("Velour", title));
  assert.deepStrictEqual(r.maybe, [], "a page with nothing to buy or download is not offered");
  world([{ id: 15, name: "Velour", host: "velour.bandcamp.com", tracks: [{ id: 150, title, dur: 900 }] }]);
  r = await search(wanted("Velour", title));
  assert.deepStrictEqual(r.maybe.map((p) => [p.why, p.link.kind]), [["length", "buy"]]);
  world([{ id: 15, name: "Velour", host: "velour.bandcamp.com", tracks: [{ id: 151, title: title + " (Marrow Remix)" }] }]);
  r = await search(wanted("Velour", title));
  assert.strictEqual(r.hit, null);
  assert.deepStrictEqual(r.maybe.map((p) => p.why), ["version"]);
});

test("Bandcamp: the three suggestions are the best three with something to buy, not the best three pages", async () => {
  reset();
  const title = "Glass Lanterns In The Fog";
  const stranger = (n) => ({ id: 60 + n, name: "Rip Station " + n, host: `ripstation${n}.bandcamp.com`, tracks: [{ id: 600 + n, title }] });
  world([{ id: 59, name: "Velour", host: "velour.bandcamp.com", tracks: [{ id: 590, title, dur: 900, buy: false }] }, ...[1, 2, 3, 4].map(stranger)]);
  const r = await search(wanted("Velour", title));
  assert.strictEqual(r.hit, null);
  assert.strictEqual(r.maybe.length, 3);
  assert.ok(r.maybe.every((p) => p.link && p.link.kind === "buy" && !p.url.includes("velour.")), r.maybe.map((p) => p.url).join(" "));
});

// ---------------- SoundCloud ----------------

const TITLE = "Glass Lanterns In The Fog";
const onSc = async (w, uploads, opts) => { scWorld(uploads, opts); await scfind.hints([w]); return scfind.find(w); };

test("SoundCloud: the same recording with a Buy link is a sure one, whoever uploaded it", async () => {
  reset();
  const r = await onSc(wanted("Velour", TITLE), [upload(21, "Some Label", "Velour - " + TITLE, BUY("somelabel.bandcamp.com"))]);
  assert.deepStrictEqual(r.link, { url: "https://somelabel.bandcamp.com/track/lanterns", kind: "buy", title: "Buy" });
  assert.strictEqual(r.page, "https://soundcloud.com/some-label/u21");
  assert.deepStrictEqual(r.proposals, []);
});

test("SoundCloud: a Free DL is sure only on the artist's own page; a stranger's is a suggestion", async () => {
  reset();
  const w = wanted("Velour", TITLE);
  const own = await onSc(w, [upload(22, "Velour", TITLE, GATE)]);
  assert.deepStrictEqual([own.link.kind, own.link.url], ["free", GATE.purchase_url]);
  const stranger = await onSc(w, [upload(23, "Rip Station", "Velour - " + TITLE, GATE)]);
  assert.strictEqual(stranger.link, undefined);
  assert.deepStrictEqual(stranger.proposals.map((p) => [p.src, p.why, p.link.kind]), [["soundcloud", "uploader", "free"]]);
  const button = await onSc(w, [upload(24, "Velour", TITLE, { downloadable: true, has_downloads_left: true })]);
  assert.deepStrictEqual(button.link, { url: "https://soundcloud.com/velour/u24", kind: "free", title: "Download on SoundCloud" });
});

test("SoundCloud: an upload with nothing to get is no suggestion, however close; the three are of those with a link", async () => {
  reset();
  const w = wanted("Velour", TITLE);
  const bare = await onSc(w, [upload(50, "Rip Station", "Velour - " + TITLE), upload(51, "Velour", TITLE, { full_duration: 900000 })]);
  assert.deepStrictEqual([bare.link, bare.proposals], [undefined, []]);
  const many = await onSc(w, [upload(52, "Velour", TITLE), upload(53, "Velour", TITLE + " ", {}),
    ...[1, 2, 3, 4].map((n) => upload(60 + n, "Rip Station " + n, "Velour - " + TITLE, GATE))]);
  assert.strictEqual(many.link, undefined);
  assert.strictEqual(many.proposals.length, 3);
  assert.ok(many.proposals.every((p) => p.link && p.link.kind === "free" && /rip-station-\d\/u6/.test(p.url)), many.proposals.map((p) => p.url).join(" "));
});

test("SoundCloud: another length or another remixer is only a suggestion", async () => {
  reset();
  const longer = await onSc(wanted("Velour", TITLE), [upload(25, "Velour", TITLE, { ...BUY("velour.bandcamp.com"), full_duration: 900000 })]);
  assert.strictEqual(longer.link, undefined);
  assert.deepStrictEqual(longer.proposals.map((p) => p.why), ["length"]);
  const w = wanted("Velour", TITLE + " (Marrow Remix)", { names: ["Velour"] });
  const other = await onSc(w, [upload(26, "Velour", TITLE + " (Sable Remix)", BUY("velour.bandcamp.com"))]);
  assert.strictEqual(other.link, undefined);
  assert.deepStrictEqual(other.proposals.map((p) => p.why), ["version"]);
});

test("SoundCloud: an equal ISRC is the same recording under another title", async () => {
  reset();
  const w = wanted("Velour", TITLE, { id: "30" });
  const uploads = [upload(30, "uploader", "Velour " + TITLE), upload(31, "Velour", "Velour " + TITLE + " Tideline",
    { ...BUY("velour.bandcamp.com"), publisher_metadata: { isrc: "GB-AAA-26-00001" } })];
  assert.strictEqual((await onSc(w, uploads)).link, undefined);
  const r = await onSc({ ...w, labels: [] }, uploads, { info: [{ id: 30, label_name: "Night Shift", publisher_metadata: { isrc: "gbaaa2600001" } }] });
  assert.strictEqual(r.page, "https://soundcloud.com/velour/u31", "never the track itself");
  const w2 = wanted("Velour", TITLE, { id: "30" });
  scWorld([], { info: [{ id: 30, label_name: "Night Shift" }] });
  await scfind.hints([w2]);
  assert.deepStrictEqual(w2.labels, ["Night Shift"], "the label SoundCloud names");
});

test("SoundCloud: a refused page never returns", async () => {
  reset();
  const w = wanted("Velour", TITLE);
  const uploads = [upload(27, "Some Label", "Velour - " + TITLE, BUY("somelabel.bandcamp.com"))];
  lookups.say("1", "https://soundcloud.com/some-label/u27", "no");
  const r = await onSc(w, uploads);
  assert.deepStrictEqual([r.link, r.proposals], [undefined, []]);
});

const IG = (words) => ({ purchase_url: "https://instagram.com/ripstation", purchase_title: words });

test("SoundCloud: a purchase button to a social or streaming site is no link, whatever its words say", async () => {
  reset();
  const w = wanted("Velour", TITLE);
  for (const url of ["https://instagram.com/ripstation", "https://www.patreon.com/ripstation", "https://open.spotify.com/track/abc"])
    for (const words of ["Buy", "Follow", "Support", "Stream", "Download", "Free Download"]) {
      const button = { purchase_url: url, purchase_title: words };
      const stranger = await onSc(w, [upload(23, "Rip Station", "Velour - " + TITLE, button)]);
      assert.strictEqual(stranger.link, undefined, `${words} ${url}`);
      assert.deepStrictEqual(stranger.proposals, [], `${words} ${url}: nothing to get, nothing to suggest`);
      assert.strictEqual((await onSc(w, [upload(22, "Velour", TITLE, button)])).link, undefined, `own page: ${words} ${url}`);
    }
  // SoundCloud's own download button next to such a button still works
  const own = await onSc(w, [upload(24, "Velour", TITLE, { ...IG("Buy"), downloadable: true, has_downloads_left: true })]);
  assert.deepStrictEqual(own.link, { url: "https://soundcloud.com/velour/u24", kind: "free", title: "Download on SoundCloud" });
});

test("SoundCloud: such a button does not push out the shop or gate link in the description", async () => {
  reset();
  const w = wanted("Velour", TITLE);
  const smart = "https://somelabel.lnk.to/lanterns", shop = "https://www.beatport.com/track/lanterns/1", gate = "https://hypeddit.com/velour/lanterns";
  for (const [words, description, url, kind] of [["Buy", "Buy: " + smart, smart, "buy"], ["Follow", "Buy: " + shop, shop, "buy"], ["Download", "Free DL: " + gate, gate, "free"]]) {
    const u = upload(23, "Rip Station", "Velour - " + TITLE, { ...IG(words), description });
    const link = core.uploadLink(u);
    assert.deepStrictEqual([link.url, link.kind], [url, kind]);
    const r = await onSc(w, [u]);
    // a stranger's free link stays a suggestion
    if (kind === "buy") assert.strictEqual(r.link.url, url);
    else assert.deepStrictEqual([r.link, r.proposals.map((p) => p.link.url)], [undefined, [url]]);
  }
});

test("SoundCloud: a label's Beatport link wins over an Instagram button and the artist's Free DL", async () => {
  reset();
  const r = await onSc(wanted("Velour", TITLE), [
    upload(41, "Rip Station", "Velour - " + TITLE, IG("Buy")),
    upload(42, "Velour", TITLE, GATE),
    upload(43, "Some Label", "Velour - " + TITLE, { ...BUY("www.beatport.com"), full_duration: 303000 })]);
  assert.deepStrictEqual([r.link.kind, r.link.url, r.page], ["buy", "https://www.beatport.com/track/lanterns", "https://soundcloud.com/some-label/u43"]);
});

test("SoundCloud: a shop's release wins over a smart link, even at the farther length", async () => {
  reset();
  const r = await onSc(wanted("Velour", TITLE), [
    upload(44, "Smart Label", "Velour - " + TITLE, { purchase_url: "https://velour.lnk.to/lanterns", purchase_title: "Buy" }),
    upload(45, "Some Label", "Velour - " + TITLE, { ...BUY("www.beatport.com"), full_duration: 306000 })]);
  assert.deepStrictEqual([r.link.url, r.page], ["https://www.beatport.com/track/lanterns", "https://soundcloud.com/some-label/u45"]);
});

// ---------------- the run ----------------

const finished = async () => { for (let i = 0; i < 2000 && linksearch.RUN.running; i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(!linksearch.RUN.running, "the run ends"); };
const run = async (force = true) => { await linksearch.start({ force }); await finished(); return linksearch.RUN; };
const twoTracks = () => reset([track(1, "Velour - " + TITLE), track(2, "Velour - Tidewater")]);
const bcShop = () => [{ id: 40, name: "Velour", host: "velour.bandcamp.com", tracks: [{ id: 400, title: TITLE }, { id: 401, title: "Tidewater" }] }];

test("the run: Bandcamp refusing, SoundCloud finishes the list", async () => {
  twoTracks();
  world([], 403);
  scWorld([upload(28, "Velour", TITLE, GATE), upload(29, "Velour", "Tidewater", GATE)]);
  const R = await run();
  assert.deepStrictEqual([R.done, R.total, R.found, R.stopped], [2, 2, 2, ["Bandcamp"]]);
  assert.ok(R.error);
  assert.strictEqual(BC.calls, 1, "Bandcamp was left alone after it refused");
  assert.deepStrictEqual(core.STATE.bandcamp, {}, "nothing recorded for a lookup that failed");
  assert.strictEqual(R.links["1"][0].url, GATE.purchase_url);
  assert.ok(R.checked["2"].sc_at && !R.checked["2"].bc_at);
});

test("the run: SoundCloud refusing, Bandcamp finishes the list", async () => {
  twoTracks();
  world(bcShop());
  scWorld([], { refuse: 429 });
  const R = await run();
  assert.deepStrictEqual([R.done, R.found, R.stopped], [2, 2, ["SoundCloud"]]);
  assert.strictEqual(SC.calls.length, 1);
  assert.strictEqual(lookups.looked("1").at, 0, "SoundCloud has not looked");
  assert.ok(linksearch.scDue(wanted("Velour", TITLE)), "and will");
  assert.ok(R.checked["1"].bc_at && !R.checked["1"].sc_at);
});

test("the run: both refusing ends it, and an automatic run waits", async () => {
  twoTracks();
  world([], 503);
  scWorld([], { refuse: 503 });
  const R = await run();
  assert.deepStrictEqual([R.done, R.stopped.sort()], [1, ["Bandcamp", "SoundCloud"]]);
  assert.ok(R.paused_until > Date.now());
  const calls = BC.calls;
  await linksearch.start();
  assert.ok(!R.running);
  assert.strictEqual(BC.calls, calls);
  world(bcShop());
  scWorld([]);
  assert.strictEqual((await run(true)).found, 2, "Search now asks again");
});

test("the run: a Buy link from SoundCloud spares the Bandcamp search; suggestions come with the rows", async () => {
  twoTracks();
  world([]);
  scWorld([upload(32, "Velour", TITLE, BUY("velour.bandcamp.com")), upload(33, "Rip Station", "Velour - Tidewater", GATE)]);
  const R = await run();
  assert.strictEqual(R.found, 1);
  assert.strictEqual(core.STATE.bandcamp["1"], undefined);
  assert.ok(core.STATE.bandcamp["2"] && !core.STATE.bandcamp["2"].url);
  assert.deepStrictEqual(R.proposals["2"].map((p) => p.why), ["uploader"]);
  assert.deepStrictEqual((await row("2")).proposals.map((p) => p.why), ["uploader"]);
});

test("a SoundCloud find the row does not show is a miss, and is searched again as usual", async () => {
  const OWN = "https://hypeddit.com/own/gate";
  reset([track(1, "Velour - " + TITLE, { purchase_url: OWN, purchase_title: "Free DL" })]);
  world([]);
  scWorld([upload(36, "Velour", TITLE, GATE)]);
  const R = await run();
  assert.deepStrictEqual([R.done, R.found, R.log.map((x) => x.found), R.links], [1, 0, [""], {}]);
  assert.deepStrictEqual((await row("1")).links.map((l) => l.url), [OWN], "the uploader's Free DL stays");
  assert.strictEqual(lookups.looked("1").link.url, GATE.purchase_url);
  const [w] = await core.bandcampWanted();
  assert.ok(!linksearch.scDue(w), "just looked up");
  assert.ok(linksearch.scDue(w, true), "Search now");
  assert.ok(linksearch.scDue({ ...w, title: "Another" }), "another name");
  lookups.setLooked("1", { ...lookups.looked("1"), at: Date.now() - 400 * 24 * 3600e3 });
  assert.ok(linksearch.scDue(w), "the days from Settings are over");

  reset([track(1, "Velour - " + TITLE, { purchase_url: SHOP, purchase_title: "Buy" })]);
  world([]);
  scWorld([upload(37, "Some Label", "Velour - " + TITLE, BUY("somelabel.bandcamp.com"))]);
  assert.deepStrictEqual(await linksearch.findOne("1"), { found: false, proposals: 0 });
});

test("Bandcamp refusing in the first run: tracks not found before still wait for its new queries", async () => {
  reset();
  await run();   // (Search now on an empty list: no source is paused any more)
  twoTracks();
  const old = (title) => ({ at: Date.now() - 24 * 3600e3, sig: "Velour\t" + title, v: core.BANDCAMP_RULES });
  core.STATE.bandcamp = { 1: old(TITLE), 2: old("Tidewater") };
  world([], 403);
  scWorld([]);
  const R = await run(false);
  assert.deepStrictEqual([R.done, R.stopped], [2, ["Bandcamp"]]);
  assert.ok(lookups.looked("1").at && lookups.looked("2").at, "SoundCloud finished");
  const list = await core.bandcampWanted();
  assert.deepStrictEqual(list.map((w) => linksearch.bcDue(w)), [true, true]);
  world([]);
  scWorld([]);
  await run();
  assert.deepStrictEqual(list.map((w) => linksearch.bcDue(w)), [false, false], "a real miss");
  await linksearch.findOne("1");
  world([], 403);
  await linksearch.findOne("1");
  assert.ok(!linksearch.bcDue(list.find((w) => w.id === "1")), "SoundCloud's later answers keep the mark");
});

test("the run: with the search switched off nothing runs", async () => {
  twoTracks();
  world(bcShop());
  scWorld([]);
  core.STATE.settings = { ...core.STATE.settings, bandcamp: false };
  const R = await run();
  assert.deepStrictEqual([R.running, BC.calls, SC.calls.length], [false, 0, 0]);
});

test("due again after the days from Settings (0 = never), and once for a record from before this version", () => {
  reset([track(1, "Velour - " + TITLE)]);
  const w = wanted("Velour", TITLE), sig = "Velour\t" + TITLE, DAY = 24 * 3600e3;
  const days = (n) => { core.STATE.settings = { ...core.STATE.settings, bandcamp_days: n }; };
  const bc = (ago) => { core.STATE.bandcamp["1"] = { at: Date.now() - ago, sig, v: core.BANDCAMP_RULES }; };
  days(7);
  assert.ok(linksearch.scDue(w) && linksearch.bcDue(w), "never looked up");
  bc(1 * DAY);
  assert.ok(linksearch.bcDue(w), "not found before this version: the new queries have not seen it");
  lookups.setLooked("1", { at: Date.now() - DAY, sig });
  assert.ok(!linksearch.scDue(w) && linksearch.bcDue(w), "SoundCloud's record says nothing about Bandcamp");
  lookups.setLooked("1", { at: Date.now() - DAY, sig, bc: true });
  assert.ok(!linksearch.scDue(w) && !linksearch.bcDue(w));
  assert.ok(linksearch.scDue({ ...w, title: "Another" }) && linksearch.bcDue({ ...w, title: "Another" }), "another name");
  assert.ok(linksearch.scDue(w, true) && linksearch.bcDue(w, true), "Search now");
  bc(8 * DAY);
  lookups.setLooked("1", { at: Date.now() - 8 * DAY, sig, bc: true });
  assert.ok(linksearch.scDue(w) && linksearch.bcDue(w));
  days(0);
  assert.ok(!linksearch.scDue(w) && !linksearch.bcDue(w), "never again");
  assert.ok(!linksearch.scDue({ ...w, prio: 2 }), "a file you have is not searched on SoundCloud");
  lookups.setLooked("1", { at: 1, sig, link: { url: GATE.purchase_url, kind: "free", title: "" }, page: SC_PAGE, bc: true });
  days(1);
  assert.ok(!linksearch.scDue(w) && !linksearch.scDue(w, true), "a link in hand");
  lookups.say("1", SC_PAGE, "no");
  assert.ok(linksearch.scDue(w), "the link refused: none in hand");
});

test("a lookup from the menu asks both, says what it has, and fails only when both do", async () => {
  twoTracks();
  world([], 403);
  scWorld([upload(34, "Rip Station", "Velour - " + TITLE, GATE)]);
  assert.deepStrictEqual(await linksearch.findOne("1"), { found: false, proposals: 1 });
  world(bcShop());
  scWorld([], { refuse: 403 });
  const f = await linksearch.findOne("1");
  assert.deepStrictEqual([f.found, f.title], [true, TITLE]);
  assert.strictEqual(lookups.looked("1").at > 0, true, "SoundCloud's record of the last good lookup stays");
  world([], 403);
  scWorld([], { refuse: 403 });
  await assert.rejects(linksearch.findOne("1"), { code: "bandcamp_failed" });
});

test("POST /api/proposals: the view with what the answer replaced, unchanged when it changed nothing", async () => {
  reset([track(1, "Velour - " + TITLE)]);
  lookups.setSeen("1", "soundcloud", [proposal()]);
  const used = await lookups.answer({ id: 1, url: SC_PAGE, say: "yes" });
  assert.deepStrictEqual([used.proposal_was, used.unchanged, used.tracks[0].links[0].url], [null, undefined, FREE_GATE]);
  const again = await lookups.answer({ id: 1, url: SC_PAGE, say: "yes" });
  assert.deepStrictEqual([again.proposal_was, again.unchanged], ["yes", true]);
  const back = await lookups.answer({ id: 1, url: SC_PAGE, say: null });
  assert.deepStrictEqual([back.proposal_was, back.tracks[0].links, back.tracks[0].proposals.length], ["yes", [], 1]);
  await assert.rejects(lookups.answer({ id: 1, url: "javascript:alert(1)", say: "yes" }), { code: "bad_request" });
  await assert.rejects(lookups.answer({ id: 1, url: SC_PAGE, say: "maybe" }), { code: "bad_request" });
});

test("an answer given while a search runs is not undone by the run's own copy", async () => {
  twoTracks();
  world([]);
  scWorld([upload(35, "Rip Station", "Velour - Tidewater", GATE)]);
  const R = await run();
  const url = R.proposals["2"][0].url;
  lookups.say("2", url, "no");
  linksearch.refresh("2");
  assert.deepStrictEqual(R.proposals["2"], []);
  lookups.say("2", url, null);
  linksearch.refresh("2");
  assert.deepStrictEqual(R.proposals["2"].map((p) => p.url), [url]);
  lookups.say("2", url, "yes");
  linksearch.refresh("2");
  assert.deepStrictEqual([R.proposals["2"], R.links["2"]], [[], undefined], "the view carries a link taken, not the run");
});

// ---------------- the page: missing tracks without a link ----------------

/** the page's own scripts in a vm (i18n, the dictionaries, app.js, then `scripts`) with a fake DOM */
function playlistPage(scripts = ["pages/playlist.js"], lang = "en") {
  const vm = require("vm");
  const WEB = path.join(__dirname, "..", "web");
  const el = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getAttribute: () => null,
    removeAttribute() {}, hasAttribute: () => false, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, appendChild: (c) => c });
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  const ctx = {
    document: { documentElement: el(), body: el(), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: el, getElementById: () => null },
    localStorage: storage, sessionStorage: storage, console, URL, setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: { language: "en", languages: ["en"], platform: "MacIntel", userAgent: "node" },
    location: { search: "", href: "http://127.0.0.1/", hostname: "127.0.0.1" },
    matchMedia: () => ({ matches: false, addEventListener() {} }), requestAnimationFrame: (f) => setTimeout(f, 0), addEventListener() {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const index = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
  const langs = [...index.matchAll(/<script src="(lang\/[^"]+)"><\/script>/g)].map((m) => m[1]);
  for (const f of ["i18n.js", ...langs, "app.js", "listkit.js", ...scripts]) vm.runInContext(fs.readFileSync(path.join(WEB, f), "utf8"), ctx, { filename: "web/" + f });
  vm.runInContext(`I18N.init('${lang}')`, ctx);
  return (code) => vm.runInContext(code, ctx);
}

test("the page: the No link filter, its list and the line above it count the same tracks", () => {
  const web = playlistPage(["pages/filekit.js", "pages/inbox.js", "pages/playlist.js"]);   // a waiting file's button is Downloads'
  const r = (id, extra = {}) => ({ id, n: id, title: "T" + id, artist: "A", user: "A", dur: "5:00", url: "https://soundcloud.com/a/t" + id,
    art: "", have: false, na: false, links: [], dead_links: [], bc_at: 0, sc_at: 0, ...extra });
  const dead = [{ url: "https://hypeddit.com/x", host: "hypeddit.com" }];
  const free = [{ kind: "free", url: "https://hypeddit.com/y", host: "hypeddit.com", title: "" }];
  const rows = [
    r(1, { have: true }), r(2, { na: true }), r(3, { bc_at: 1e12 }) /* its file waits */, r(4, { bc_at: 1e12 }) /* just downloaded */,
    r(5, { links: free, bc_at: 1e12 }),
    r(6), r(7, { bc_at: 1e12 }) /* queued */, r(8, { sc_at: 1e12 }), r(9, { bc_at: 1e12, sc_at: 1e12, dead_links: dead }), r(10, { dead_links: dead }), r(11), r(12, { na: true, bc_at: 1e12 }),
  ];
  web(`DATA = { tracks: ${JSON.stringify(rows)}, missing: 9, settings: {} };
    INBOX = { items: [{ id: 3, name: 'T3.wav' }] };
    FREEDL_GOT.set('4', { name: 'T4.wav' });
    BC = { running: true, pending: [6, 7], now_id: 6 };`);
  assert.deepStrictEqual(JSON.parse(web("JSON.stringify(DATA.tracks.map(noLinkState))")),
    [null, null, null, null, null, "queued", "queued", "notFound", "notFound", "dead", "none", null]);

  web("MV_SHOW.set(['none'])");
  const count = web("MV_SHOW.counts().none");
  const body = web("PAGES.missing.body('')");
  assert.strictEqual(web("LAST_ROWS.length"), count);
  assert.strictEqual(count, 6);
  const line = /<div class="note-line nolink-line">(.*?)<\/div>/.exec(body)[1].replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ");
  assert.strictEqual(line, "2 not found \u00b7 2 in the queue \u00b7 1 with a link that stopped working \u00b7 1 not looked up yet");
  assert.strictEqual(line.match(/\d+/g).reduce((a, n) => a + Number(n), 0), count);

  // a row says the same on every list; a track not available says nothing
  const mark = (id) => web(`noLinkNote(DATA.tracks.find((x) => x.id === ${id}))`);
  assert.strictEqual(mark(2), "");
  assert.strictEqual(mark(12), "");
  assert.match(mark(8), /onclick="bandcampFind[^>]*title="Looked up on SoundCloud \([^)]+\)\. Settings &gt; Finding links[^"]*">.*Find link</);
  assert.match(mark(9), /SoundCloud \([^)]+\) and Bandcamp \([^)]+\)/);
  web("MV_SHOW.set([])");
  assert.ok(!web("PAGES.missing.body('')").includes("nolink-line"));
});

const trackRows = () => [
  { id: "1", title: "Delta", artist: "A", dur: "4:00", added: 3, bc_at: 1e12 },
  { id: "2", title: "alpha 10", artist: "B", dur: "9:00", added: 0 },
  { id: "3", title: "Alpha 2", artist: "C", dur: "5:00", added: 1, links: [{ kind: "buy", url: "https://a.bandcamp.com/x", host: "a.bandcamp.com", title: "" }] },
  { id: "4", title: "Charlie", artist: "D", dur: "6:00", added: 2, check_name: true },
  { id: "5", title: "Bravo", artist: "E", dur: "3:00", added: 4, na: true },
].map((r, i) => ({ n: i + 1, user: r.artist, url: "https://soundcloud.com/a/t" + r.id, art: "", have: false, na: false, links: [], dead_links: [], bc_at: 0, sc_at: 0, ...r }));
/** the ids of the track rows in the drawn html, top to bottom */
const drawnIds = (html) => [...html.matchAll(/<div class="tr[^"]*" role="row" data-key="([^"]*)"/g)].map((m) => m[1]);

test("the page: the list is filtered, then searched, then sorted, and Copy links follows it", () => {
  const web = playlistPage(["pages/playlist.js", "pages/proposals.js"]);
  web(`ncTip = () => ''; setPref = (k, v) => { PREFS[k] = v; }; renderTop = () => {};
    DATA = { tracks: ${JSON.stringify(trackRows())}, missing: 4, settings: {} };`);
  const body = () => drawnIds(web("PAGES.missing.body('')"));
  assert.deepStrictEqual(body(), ["1", "2", "3", "4", "5"], "playlist order, the not available section last");
  web("MV_SORT.click('title')");
  assert.deepStrictEqual(body(), ["3", "2", "4", "1", "5"]);
  web("MV_SHOW.set(['none', 'names'])");   // two groups: both must hold
  assert.deepStrictEqual(body(), ["4", "5"]);
  web("MV_SHOW.set(['none'])");
  assert.deepStrictEqual(body(), ["2", "4", "1", "5"]);
  assert.deepStrictEqual(drawnIds(web("PAGES.missing.body('alpha')")), ["2"], "the search narrows the filtered rows");
  body();
  assert.deepStrictEqual(JSON.parse(web("JSON.stringify(LAST_ROWS.map((r) => r.id))")), ["2", "4", "1"]);
  assert.deepStrictEqual(JSON.parse(web("JSON.stringify(MV_LIST.keys)")), ["2", "4", "1", "5"], "the arrow keys walk what is drawn");
  web("MV_SHOW.set([]); MV_SORT.set('added')");
  assert.deepStrictEqual(body(), ["1", "4", "3", "2", "5"], "newest first, a track without a date last");
});

test("the page: Copy links follows the order on screen", () => {
  const web = playlistPage(["pages/playlist.js", "pages/proposals.js"]);
  const link = (id) => ({ links: [{ kind: "free", url: "https://hypeddit.com/" + id, host: "hypeddit.com", title: "" }] });
  web(`ncTip = () => ''; setPref = (k, v) => { PREFS[k] = v; }; renderTop = () => {}; var COPIED = ''; copyText = (text) => { COPIED = text; };
    DATA = { tracks: ${JSON.stringify(trackRows().map((r) => ({ ...r, ...link(r.id) })))}, settings: {} };
    AL_SORT.set('dur', 'desc'); PAGES.all.body(''); copyLinks();`);
  assert.deepStrictEqual(web("COPIED").split("\n").map((l) => l.split("\t")[1].split("/").pop()), ["2", "4", "3", "1", "5"]);
});

const rowOf = (extra) => ({ id: "7", n: 1, title: "Tidewater", artist: "Velour", user: "Velour", dur: "5:00", url: "https://soundcloud.com/a/t7",
  art: "", have: false, na: false, links: [], dead_links: [], proposals: [], bc_at: 0, sc_at: 0, ...extra });
const DEAD = [{ url: "https://hypeddit.com/x", host: "hypeddit.com" }];

test("the page: a row without a link offers Find link or its suggestions, and says when it is searching", async () => {
  const web = playlistPage(["pages/playlist.js", "pages/proposals.js"]);
  const note = (extra) => web(`noLinkNote(${JSON.stringify(rowOf(extra))})`);
  for (const extra of [{}, { bc_at: 1e12, sc_at: 1e12 }, { dead_links: DEAD, bc_at: 1e12 }])
    assert.match(note(extra), /^<button class="btn btn-sm first" onclick="bandcampFind\(&quot;7&quot;\)".*>Find link<\/button>$/);
  assert.match(note({ dead_links: DEAD }), /title="The free download on hypeddit\.com doesn’t work\. Look for another link\."/);
  assert.match(note({ bc_at: 1e12, proposals: [{ url: "https://a" }, { url: "https://b" }] }), /onclick="prpShow\(&quot;7&quot;\)".*>Suggestions \(2\)<\/button>$/);
  // asked by hand: the row says it is searching until the answer is in, then offers again
  web(`DATA = { tracks: [${JSON.stringify(rowOf({ id: 7 }))}], settings: {} };
    var DREW = [], FAIL;
    render = () => { DREW.push(noLinkNote(DATA.tracks[0])); }; toast = () => {};
    api = () => new Promise((ok, no) => { FAIL = no; });`);
  const done = web("bandcampFind(7)");
  web("bandcampFind(7)");   // a second press while it runs does nothing
  assert.match(web("DREW.join('|')"), /^<span class="bc-row"><span class="spin"><\/span>[^<]+<\/span>$/);
  web("FAIL(new Error('x'))");
  await done;
  assert.match(web("DREW[DREW.length - 1]"), />Find link</);
});

test("the page: a file waiting in Downloads carries the fit Downloads gives it, unless it is exact", () => {
  const web = playlistPage(["pages/filekit.js", "pages/inbox.js", "pages/playlist.js"]);
  // `exact` is the server's word for surely the same recording (core.ts inboxExact)
  const line = (item) => web(`INBOX = { items: [${JSON.stringify({ id: "7", name: "other name.wav", score: 1, dur_diff: 0, exact: false, ...item })}] };
    fileLine(${JSON.stringify(rowOf({ in_inbox: { name: "other name.wav" } }))})`);
  assert.ok(!line({ exact: true }).includes("class=\"tag"));
  assert.match(line({ score: 0.7 }), /class="tags"><span class="tag"[^>]*><span class="tx">Close match · name differs</);
  assert.match(line({ dur_diff: 30 }), /class="tag tag-warn"[^>]*><span class="tx">Close match · \+30 s</);
});

/** a page that starts moves, against a server that replaces a file only when `replace` names it (HAS: that file's
 *  key, '' when the track has none). `sent`: the move requests, `asked`: the questions, `said`: the toasts */
function movePage(scripts = []) {
  const web = playlistPage(["pages/filekit.js", "pages/inbox.js", "pages/playlist.js", ...scripts]);
  web(`var sent = [], asked = [], said = [], ANSWER = true, HAS = '', FAIL = '';
    api = async (url, body) => {
      if (url !== '/api/inbox-move') return {};
      sent.push(JSON.parse(JSON.stringify(body)));
      if (FAIL) throw Object.assign(new Error(FAIL), { code: FAIL, vars: { name: body.file } });
      if (HAS && body.replace !== HAS) throw Object.assign(new Error('would replace'), { code: 'would_replace', vars: { name: body.file, cur: '~/Music/old.mp3', key: HAS } });
      return { tracks: [], libraries: [], move_report: { key: '/music/' + body.file, undo: [] } };
    };
    uiConfirm = async (o) => { asked.push(o.title); return ANSWER; };
    toast = (msg, isErr) => { said.push([msg, !!isErr]); };
    loadInbox = async () => {}; render = () => {};
    var playBtn = () => '', filePath = () => '', scCan = () => false, titleLink = () => '';   // the player's and Discover's: not what these rows are about
    DATA = { tracks: [], libraries: [], settings: {} };
  0`);
  return web;
}
const waiting = (extra) => ({ id: "7", name: "Velour - Tidewater.wav", action: "move", score: 1, dur_diff: 0, exact: true, ...extra });
const out = (web, what) => JSON.parse(web(`JSON.stringify(${what})`));
/** press the button drawn in `html` whose handler calls `fn`, as the page would: with the data it carries */
function pressIn(web, html, fn) {
  const tag = (html.match(/<button[^>]*>/g) || []).find((b) => b.includes(`onclick="${fn}(`));
  assert.ok(tag, `no button calls ${fn}: ${html.slice(0, 300)}`);
  const unescape = (v) => v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const data = Object.fromEntries([...tag.matchAll(/data-([a-z]+)="([^"]*)"/g)].map((m) => [m[1], unescape(m[2])]));
  return web(`(function () { return ${unescape(tag.match(/onclick="([^"]*)"/)[1])}; }).call({ dataset: ${JSON.stringify(data)}, disabled: false, innerHTML: '' })`);
}
const settle = () => new Promise((r) => setTimeout(r, 5));

test("moves from a track's row (Missing, Have, Your Likes): the waiting file's button asks before it replaces", async () => {
  const web = movePage(["pages/likes.js"]);
  const press = async (item, row, { has = "", answer = true } = {}) => {
    web(`INBOX = { items: [${JSON.stringify(item)}] }; sent = []; asked = []; said = []; HAS = ${JSON.stringify(has)}; ANSWER = ${answer}; PAGE = 'missing'; 0`);
    const html = web(`trackRow(${JSON.stringify(row)})`);
    await pressIn(web, html, "inboxMove");
    return { sent: out(web, "sent"), asked: out(web, "asked"), failed: out(web, "said").filter((s) => s[1]) };
  };
  // Missing: nothing to replace, one request, no question
  let r = await press(waiting(), rowOf({}));
  assert.deepStrictEqual(r.sent, [{ file: "Velour - Tidewater.wav", id: "7" }]);
  assert.deepStrictEqual(r.asked, []);
  // Missing, but the server has a file for the track by now: asked, then sent again naming it
  r = await press(waiting(), rowOf({}), { has: "/music/old.mp3" });
  assert.strictEqual(r.asked.length, 1);
  assert.deepStrictEqual(r.sent.map((b) => b.replace), [undefined, "/music/old.mp3"]);
  r = await press(waiting(), rowOf({}), { has: "/music/old.mp3", answer: false });
  assert.strictEqual(r.sent.length, 1, "a no sends nothing more");
  assert.deepStrictEqual(r.failed, [], "a no is not a failure");
  // Have, an upgrade row: the button does not show which file goes, so it is asked about first
  r = await press(waiting({ action: "upgrade", cur_file: "/music/old.mp3", cur_stamp: "1:2" }), rowOf({ have: true, upgrade: true, file: "/music/old.mp3" }), { has: "/music/old.mp3" });
  assert.deepStrictEqual(r.sent.map((b) => b.replace), [undefined, "/music/old.mp3"]);
  assert.strictEqual(r.asked.length, 1);
  // Your Likes: the same button in its own row
  web(`INBOX = { items: [${JSON.stringify(waiting())}] }; 0`);
  const liked = { id: "7", n: 1, url: "https://soundcloud.com/a/t7", title: "Tidewater", artist: "Velour", user: "Velour", have: false, in_playlist: [], in_active: true, links: [], art: "", dur: "5:00" };
  assert.match(web(`lkRow(${JSON.stringify(liked)}, { likes_lib: true })`), /onclick="inboxMove\(/);
});

test("a button drawn before the list was read again moves the file it showed, or nothing", async () => {
  const web = movePage();
  const mine = waiting(), other = waiting({ id: "8", name: "Other - Track.wav" });
  const draw = (items, code) => { web(`INBOX = { items: ${JSON.stringify(items)}, unmatched: [], hidden: [], spares: [] }; sent = []; asked = []; said = []; HAS = ''; PAGE = 'inbox'; 0`); return web(code); };
  const reread = (items) => web(`INBOX = { items: ${JSON.stringify(items)}, unmatched: [], hidden: [], spares: [] }; 0`);
  // a matched row, on Missing and on Downloads: a new file came in above it
  for (const code of [`waitingBtn(${JSON.stringify(rowOf({}))})`, `ibRow(INBOX.items[0])`]) {
    const html = draw([mine], code);
    reread([other, mine]);
    await pressIn(web, html, "inboxMove");
    assert.deepStrictEqual(out(web, "sent"), [{ file: mine.name, id: "7" }], code);
    // the file is gone, or it now replaces another one than the row named: nothing is sent, and the page says so
    for (const now of [[other], [{ ...mine, action: "upgrade", cur_file: "/music/x.mp3", cur_stamp: "1:2" }]]) {
      const before = draw([mine], code);
      reread(now);
      await pressIn(web, before, "inboxMove");
      assert.deepStrictEqual([out(web, "sent"), out(web, "said").length], [[], 1], code);
    }
  }
  // a row of a file that matches nothing: Move
  const loose = waiting({ id: undefined, action: undefined, name: "Loose.wav", n: 1 }), next = { ...loose, name: "Newer.wav" };
  web(`INBOX = { items: [], unmatched: ${JSON.stringify([loose])}, hidden: [], spares: [] }; sent = []; PAGE = 'inbox'; 0`);
  const html = web("ibOtherRow(INBOX.unmatched[0])");
  web(`INBOX.unmatched = ${JSON.stringify([next, loose])}; 0`);
  await pressIn(web, html, "ibMoveOther");
  assert.deepStrictEqual(out(web, "sent").map((b) => b.file), ["Loose.wav"]);
});

test("of two waiting files of a track, its row and Work through take the best one", async () => {
  const web = movePage(["pages/workthrough.js"]);
  const mp3 = waiting({ name: "Velour - Tidewater.mp3", best: false, lossy: true }), wav = waiting({ best: true });
  web(`INBOX = { items: ${JSON.stringify([mp3, wav])} }; sent = []; HAS = ''; PAGE = 'missing'; 0`);
  await pressIn(web, web(`waitingBtn(${JSON.stringify(rowOf({}))})`), "inboxMove");
  assert.deepStrictEqual(out(web, "sent").map((b) => b.file), [wav.name]);
  assert.strictEqual(web(`waitingFile({ id: '7' }).name`), wav.name);
  assert.strictEqual(web(`ibFirstOf(${JSON.stringify([mp3])}, '7').name`), mp3.name, "the only one, best or not");
  assert.strictEqual(web(`ibFirstOf(${JSON.stringify([mp3, wav])}, '7').name`), wav.name);
  web(`api = async () => ({ items: ${JSON.stringify([mp3, wav])} }); const track = { id: '7' }; wtCurrent = () => track; wtStatus = () => {}; WT = { busy: false, found: null, pick: null }; 0`);
  await web("wtPoll()");
  assert.strictEqual(web("WT.found.name"), wav.name);
});

test("moves from Work through: a found file and an offered one ask before they replace, and a no is not a failure", async () => {
  const web = movePage(["pages/workthrough.js"]);
  const press = async (item, which, { has = "", answer = true, fail = "" } = {}) => {
    web(`sent = []; asked = []; said = []; HAS = ${JSON.stringify(has)}; ANSWER = ${answer}; FAIL = ${JSON.stringify(fail)};
      DATA.tracks = [{ id: '7', title: 'Tidewater', have: false, na: false }];
      WT = { ids: ['7'], i: 0, moved: 0, busy: false, dlg: { querySelector: () => null }, found: null, pick: null };
      WT.${which} = ${JSON.stringify(item)};
      var advanced = 0, redrawn = 0;
      wtAdvanceAfter = () => { advanced++; }; wtStatus = () => { redrawn++; }; 0`);
    await web(`wtMove(WT.${which})`);
    await settle();
    return { sent: out(web, "sent"), asked: out(web, "asked"), failed: out(web, "said").filter((s) => s[1]), advanced: web("advanced"), busy: web("WT.busy"), moved: web("WT.moved") };
  };
  for (const which of ["found", "pick"]) {
    let r = await press(waiting({ zip: "Album.zip" }), which);
    assert.deepStrictEqual(r.sent, [{ file: "Velour - Tidewater.wav", zip: "Album.zip", id: "7" }]);
    assert.deepStrictEqual([r.asked.length, r.advanced, r.moved, r.busy], [0, 1, 1, false], which);
    r = await press(waiting(), which, { has: "/music/old.mp3" });
    assert.deepStrictEqual(r.sent.map((b) => b.replace), [undefined, "/music/old.mp3"], which);
    assert.deepStrictEqual([r.asked.length, r.failed.length, r.advanced], [1, 0, 1], which);
    r = await press(waiting(), which, { has: "/music/old.mp3", answer: false });
    assert.deepStrictEqual([r.sent.length, r.failed.length, r.advanced, r.moved, r.busy], [1, 0, 0, 0, false], which);
  }
  const up = await press(waiting({ action: "upgrade", cur_file: "/music/old.mp3", cur_stamp: "1:2" }), "found", { has: "/music/old.mp3" });
  assert.deepStrictEqual([up.sent.map((b) => b.replace), up.asked.length], [[undefined, "/music/old.mp3"], 1]);
  // another refusal is said, and the file stays offered
  const failed = await press(waiting(), "found", { fail: "name_taken" });
  assert.deepStrictEqual([failed.failed.length, failed.advanced, failed.busy], [1, 0, false]);
});

test("the page: a Free DL says whether DJ HQ downloads it or a web page opens", () => {
  const web = playlistPage(["pages/playlist.js"]);
  const btn = (l) => web(`linkBtn(${JSON.stringify(rowOf({ links: [{ kind: "free", host: "h.com", title: "", ...l }] }))}, 'free')`);
  const has = (html, name) => html.includes(web(`icon('${name}')`));
  const page = btn({ url: "https://h.com/a" }), own = btn({ url: "https://h.com/b", via: "addon" });
  assert.match(page, /title="h\.com · opens in the browser"/);
  assert.ok(has(page, "external") && !has(page, "download"));
  assert.match(own, /title="h\.com"/);
  assert.ok(has(own, "download") && !has(own, "external"));
  const item = (l) => JSON.parse(web(`JSON.stringify(freeDlItem(${JSON.stringify(rowOf({ links: [{ kind: "free", url: "https://h.com/a", host: "h.com", ...l }] }))}))`));
  assert.strictEqual(item({}).icon, "external");
  assert.ok(item({}).hint.endsWith(" · opens in the browser"));
  assert.strictEqual(item({ via: "addon" }).icon, "download");
});

test("the page: a track without a file has the searches first and one item for all its links", () => {
  const web = playlistPage(["pages/playlist.js", "pages/proposals.js"]);
  web(`var ITEMS, COPIED; showMenu = (a, items) => { ITEMS = items; }; scMenuItems = () => [{ label: 'PAGE' }]; scCan = () => false;
    revealItem = () => null; copyText = (text, said) => { COPIED = [text, said]; };`);
  const open = (extra) => {
    web(`DATA = { tracks: [${JSON.stringify(rowOf(extra))}], settings: {} }; rowMenu(null, '7')`);
    return JSON.parse(web("JSON.stringify(ITEMS.map((i) => typeof i === 'string' ? i : i.label))"));
  };
  const links = [{ kind: "free", url: "https://h.com/a", host: "h.com" }, { kind: "buy", url: "https://shop.com/b", host: "shop.com" }];
  const items = open({ links });
  assert.deepStrictEqual(items.slice(0, 3), [web("t('playlist.menu.bandcamp')"), web("t('beatport.menu')"), "-"]);
  assert.ok(items.indexOf("PAGE") < items.indexOf("Copy 2 links") && items.indexOf("Copy 2 links") < items.indexOf("Free DL doesn’t work (h.com)"), items.join(", "));
  assert.ok(!items.some((x) => /Copy (Free DL|Buy) link/.test(x)));
  web("ITEMS.find((i) => i.label === 'Copy 2 links').onclick()");
  assert.deepStrictEqual(JSON.parse(web("JSON.stringify(COPIED)")), ["https://h.com/a\nhttps://shop.com/b", "Copied 2 links"]);
  // a row with a file keeps the searches below its own items
  const have = open({ have: true, file: "a.wav", path: "/m/a.wav" });
  assert.strictEqual(have[0], web("t('playlist.menu.match')"));
  assert.ok(have.indexOf(web("t('playlist.menu.bandcamp')")) > have.indexOf("PAGE"));
});

test("the page: a playlist's texts name no one service", () => {
  for (const [lang, want] of [["en", "Not available now"], ["pl", "Teraz niedostępny"]]) {
    const web = playlistPage(["pages/playlist.js"], lang);
    for (const key of ["playlist.status.na", "tags.status.tipNa", "playlist.assign.sub", "playlist.check.why.longer", "playlist.check.why.shorter",
      "playlist.resetTip", "playlist.resetDone", "common.history.kind.name_reset"])
      assert.ok(!web(`t('${key}', { name: 'x', dur: '1:00', secs: 3 })`).includes("SoundCloud"), `${lang} ${key}`);
    assert.strictEqual(web("t('playlist.status.na')"), want);
  }
});

test("the page: a found link that brought no file offers Wrong link, and says the link went", async () => {
  const web = playlistPage(["pages/playlist.js", "pages/proposals.js"]);
  const found = { kind: "free", url: GATE.purchase_url, host: "hypeddit.com", title: "", pick: SC_PAGE };
  const own = { kind: "free", url: "https://hypeddit.com/own/gate", host: "hypeddit.com", title: "" };
  web(`DATA = { tracks: [{ id: 1, links: [${JSON.stringify(found)}] }, { id: 2, links: [${JSON.stringify(own)}] }], settings: {} };
    var TOASTS = [], POSTS = [];
    toast = (msg, isErr, ms, action) => { TOASTS.push({ msg, action }); };
    qTask = (label, fn) => fn({});
    render = () => {}; buyLookupRun = () => {}; open = () => {};
    api = async (path, body) => { if (path === '/api/fetch-link') return {}; POSTS.push([path, body]); return { ...DATA, proposal_was: null }; };`);
  const last = () => web("TOASTS[TOASTS.length - 1]");
  const noFile = async (id, url) => { await web(`freeDownload(${JSON.stringify(url)}, null, { id: '${id}' })`); return last().action; };

  const wrong = await noFile(1, found.url);
  assert.strictEqual(wrong.label, "Wrong link");
  await wrong.onclick();
  assert.deepStrictEqual(JSON.parse(web("JSON.stringify(POSTS.pop())")), ["/api/proposals", { id: 1, url: SC_PAGE, say: "no" }]);
  assert.deepStrictEqual([last().msg, last().action.label], ["Link removed", "Undo"]);

  const dead = await noFile(2, own.url);
  assert.strictEqual(dead.label, web("t('common.dlDead.mark')"));
  await dead.onclick();
  assert.strictEqual(web("POSTS.pop()[0]"), "/api/dl-dead");

  // "Not this track" on a suggestion is still a suggestion removed
  await web(`prpSay(2, ${JSON.stringify(SC_PAGE)}, 'no')`);
  assert.strictEqual(last().msg, "Suggestion removed");
});

test("the page: SoundCloud playing takes Bandcamp's card away, not while it is still being paused for it", () => {
  const web = playlistPage(["player.js", "pages/proposals.js"], "pl");
  web(`var SC = { now: { playing: true } }, CLOSED = 0; bcpClose = () => { CLOSED++; };`);
  web("BCP.since = Date.now(); plModel()");
  assert.strictEqual(web("CLOSED"), 0, "just opened");
  web("BCP.since = Date.now() - 3000; SC.now.playing = false; plModel()");
  assert.strictEqual(web("CLOSED"), 0, "SoundCloud paused");
  web("SC.now.playing = true; plModel()");
  assert.strictEqual(web("CLOSED"), 1);
  assert.strictEqual(web("t('app.queue.bandcampStopped', { name: I18N.list(['SoundCloud', 'Bandcamp']) })"),
    "SoundCloud i Bandcamp: przerwa w szukaniu. DJ HQ dokończy później.");
  assert.strictEqual(web("t('proposals.linkRemoved')"), "Usunięto link");
});

test("the page: a running search puts what it found into rows whose ids are text", () => {
  const web = playlistPage();
  web(`var RENDERS = 0; render = () => { RENDERS++; };
    DATA = { tracks: [{ id: '101', links: [] }, { id: 'youtube:abc', links: [] }], settings: {} };
    BC = { running: true, pending: [], now_id: null, links: {}, checked: {}, proposals: {} };
    for (const id of ['101', 'youtube:abc']) {
      BC.links[id] = [{ kind: 'free', url: 'https://hypeddit.com/' + id, host: 'hypeddit.com' }];
      BC.checked[id] = { sc_at: 7, bc_at: 8 };
      BC.proposals[id] = [{ url: 'https://soundcloud.com/a/' + id }];
    }
    bcRows(null);`);
  const rows = JSON.parse(web("JSON.stringify(DATA.tracks)"));
  for (const r of rows) {
    assert.deepStrictEqual(r.links.map((l) => l.url), ["https://hypeddit.com/" + r.id], r.id);
    assert.deepStrictEqual([r.sc_at, r.bc_at], [7, 8], r.id);
    assert.deepStrictEqual(r.proposals.map((x) => x.url), ["https://soundcloud.com/a/" + r.id], r.id);
  }
  assert.strictEqual(web("RENDERS"), 1);
});

test("the page: every label of a row with a text id has a handler that runs", () => {
  const web = playlistPage(["player.js", "pages/playlist.js"]);
  web(`var CALLS = [];
    for (const f of ['tagMenuRow', 'openCheckMatch', 'openCheckNames', 'openAssign']) globalThis[f] = (...a) => { CALLS.push([f, a]); };
    cfWhy = () => ''; ncTip = () => 'tip';
    DATA = { tracks: [], settings: {} };`);
  const r = { id: "youtube:abc", n: 1, title: "Glass Lanterns", artist: "Velour", user: "Velour", dur: "5:00", url: "https://youtube.com/watch?v=abc",
    art: "", have: true, na: false, links: [], file: "Velour - Glass Lanterns.wav", tagged: false, check_match: true, check_name: true };
  const html = web(`trackRow(${JSON.stringify(r)}, { status: false })`) + web(`fileIssueTags(${JSON.stringify(r)}).join('')`);
  const handlers = [...html.matchAll(/ onclick="([^"]*)"/g)].map((m) => m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
  for (const code of handlers) assert.doesNotThrow(() => new Function("event", code), code);
  const stop = "({ stopPropagation() {} })";
  for (const code of handlers.filter((c) => /tagMenuRow|openCheckMatch|openCheckNames|openAssign/.test(c)))
    web(`(function (event) { ${code} }).call({}, ${stop})`);
  const calls = JSON.parse(web("JSON.stringify(CALLS)"));
  const got = (name) => calls.filter((c) => c[0] === name).map((c) => c[1]);
  // the file line draws its labels twice (full and compact), so a handler may run more than once
  const ids = (name, arg) => [...new Set(got(name).map(arg))];
  assert.deepStrictEqual(ids("tagMenuRow", (a) => a[1]), ["youtube:abc"]);
  assert.deepStrictEqual(ids("openCheckMatch", (a) => a[0]), ["youtube:abc"]);
  assert.deepStrictEqual(ids("openAssign", (a) => a[0]), ["youtube:abc"]);
  assert.deepStrictEqual(ids("openCheckNames", (a) => a[1].id), ["youtube:abc"]);
  assert.strictEqual(got("openCheckNames").length, 2, "the row's label and Prepare's button");
});

test("the app's window hands only web addresses to the system", () => {
  for (const url of ["http://example.com/a", "https://velour.bandcamp.com/track/glass-lanterns", "HTTPS://EXAMPLE.COM", "http://127.0.0.1:8765/"])
    assert.strictEqual(core.isWebUrl(url), true, url);
  for (const url of ["file:///etc/hosts", "javascript:alert(1)", "smb://host/share", "x-apple.systempreferences:com.apple.preference.security",
    "ms-settings:privacy", "", "not a url", "//example.com/a", "https://"])
    assert.strictEqual(core.isWebUrl(url), false, url);
});

(async () => {
  for (const t of pending) await t();
  globalThis.fetch = realFetch;
  core.shutdown();
  for (const d of tmps) fs.rmSync(d, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
