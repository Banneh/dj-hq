/* Offline checks of the link searches: what src/lookups.ts keeps and how it reaches a row, and how a
 * Bandcamp search ends in a sure link or a suggestion.
 *
 *   npm run test:lookups
 *
 * The state is a fresh one in a temp folder and nothing is fetched: globalThis.fetch is a stand-in that
 * answers from a made-up Bandcamp (and refuses anything else), and the SoundCloud client_id is "test". */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const core = require("../dist/core");
const lookups = require("../dist/lookups");
const bandcamp = require("../dist/bandcamp");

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
const row = async (id) => (await core.buildView()).tracks.find((r) => r.id === id);

const SC_PAGE = "https://soundcloud.com/velour/glass-lanterns";
const FREE_GATE = "https://hypeddit.com/velour/glass-lanterns";
const SHOP = "https://velour.bandcamp.com/track/glass-lanterns";
const proposal = (extra = {}) => ({ src: "soundcloud", url: SC_PAGE, title: "Glass Lanterns", by: "Velour", dur: 301,
  link: { url: FREE_GATE, kind: "free", title: "Free DL" }, why: "uploader", score: 0.8, ...extra });

// ---------------- the store ----------------

test("a link the SoundCloud search found only fills a gap, and can be fetched", async () => {
  reset([track(1, "Velour - Glass Lanterns")]);
  assert.deepStrictEqual((await row(1)).links, []);
  lookups.setLooked(1, { at: 5, sig: "x", link: { url: FREE_GATE, kind: "free", title: "Free DL" }, page: SC_PAGE });
  const r = await row(1);
  assert.deepStrictEqual(r.links.map((l) => [l.url, l.kind, l.found, l.src, l.pick]), [[FREE_GATE, "free", true, "soundcloud", SC_PAGE]]);
  assert.strictEqual(r.sc_at, 5);
  assert.strictEqual(core.knownLink("1", FREE_GATE).link.url, FREE_GATE);
  assert.strictEqual(core.knownLink("", FREE_GATE).id, 1);
  assert.deepStrictEqual(core.linksOf(1).map((l) => l.url), [FREE_GATE]);
  assert.deepStrictEqual(core.trackLinks(core.STATE.libraries[0].playlist.tracks[0]), [], "never part of trackLinks");
  assert.deepStrictEqual(core.trackFreeUrls(core.STATE.libraries[0].playlist.tracks[0]), []);
  // the uploader's own free link stays; the found one adds nothing
  core.STATE.libraries[0].playlist.tracks = [track(1, "Velour - Glass Lanterns", { purchase_url: "https://hypeddit.com/own/gate", purchase_title: "Free DL" })];
  assert.deepStrictEqual((await row(1)).links.map((l) => l.url), ["https://hypeddit.com/own/gate"]);
});

test("marking a track not available stores the same signature with a found link and without one", async () => {
  reset([track(1, "Velour - Glass Lanterns")]);
  await core.setOverride({ id: 1, status: "na" });
  const without = core.STATE.na["1"].sig;
  await core.setOverride({ id: 1, status: null });
  lookups.setLooked(1, { at: 5, sig: "x", link: { url: FREE_GATE, kind: "free", title: "Free DL" }, page: SC_PAGE });
  await core.setOverride({ id: 1, status: "na" });
  assert.strictEqual(core.STATE.na["1"].sig, without);
  const r = await row(1);
  assert.strictEqual(r.na, true, "the found link does not end the mark");
});

test("Use this link, then taken back, gives the view there was before; a refused page never returns", async () => {
  reset([track(1, "Velour - Glass Lanterns")]);
  lookups.setSeen(1, "soundcloud", [proposal()]);
  const before = await row(1);
  assert.deepStrictEqual(before.proposals.map((p) => p.url), [SC_PAGE]);
  assert.strictEqual(lookups.say(1, SC_PAGE, "yes"), null);
  const used = await row(1);
  assert.deepStrictEqual(used.links.map((l) => [l.url, l.src, l.pick]), [[FREE_GATE, "soundcloud", SC_PAGE]]);
  assert.strictEqual(used.proposals, undefined);
  assert.strictEqual(lookups.say(1, SC_PAGE, "yes"), "yes", "said already: nothing changes");
  assert.strictEqual(lookups.say(1, SC_PAGE, null), "yes");
  assert.deepStrictEqual(await row(1), before);
  assert.strictEqual(lookups.say(1, SC_PAGE, "no"), null);
  assert.strictEqual((await row(1)).proposals, undefined);
  assert.ok(core.bandcampNo(1, SC_PAGE));
  lookups.setSeen(1, "soundcloud", [proposal()]);
  assert.strictEqual((await row(1)).proposals, undefined, "found again, still not offered");
  assert.strictEqual(lookups.say(1, SC_PAGE, null), "no");
  assert.strictEqual((await row(1)).proposals.length, 1);
});

test("a link taken and then refused can be taken back: the link returns", async () => {
  reset([track(1, "Velour - Glass Lanterns")]);
  lookups.setSeen(1, "bandcamp", [proposal({ src: "bandcamp", url: SHOP, link: { url: SHOP, kind: "buy", title: "Glass Lanterns" } })]);
  lookups.say(1, SHOP, "yes");
  assert.deepStrictEqual((await row(1)).links.map((l) => [l.kind, l.src, l.pick]), [["buy", "bandcamp", SHOP]]);
  lookups.setSeen(1, "bandcamp", []);   // a later search no longer has it
  assert.strictEqual(lookups.say(1, SHOP, "no"), "yes");
  assert.deepStrictEqual((await row(1)).links, []);
  assert.strictEqual(lookups.say(1, SHOP, "yes"), "no");
  assert.deepStrictEqual((await row(1)).links.map((l) => l.url), [SHOP]);
});

test("suggestions: three per source, https pages only, none for a track that has a Buy link, no Use for a kind it has", async () => {
  reset([track(1, "Velour - Glass Lanterns")]);
  lookups.setSeen(1, "soundcloud", [0.6, 0.9, 0.7, 0.8].map((score) => proposal({ url: SC_PAGE + "-" + score, score }))
    .concat(proposal({ url: "http://soundcloud.com/plain/http", score: 1 })));
  assert.deepStrictEqual((await row(1)).proposals.map((p) => p.score), [0.9, 0.7, 0.8], "the best three, in the order given");
  assert.throws(() => (lookups.setSeen(1, "soundcloud", [proposal({ link: undefined })]), lookups.say(1, SC_PAGE, "yes")), { code: "bad_request" });
  lookups.setSeen(1, "soundcloud", [proposal()]);
  core.STATE.libraries[0].playlist.tracks = [track(1, "Velour - Glass Lanterns", { purchase_url: "https://hypeddit.com/own/gate", purchase_title: "Free DL" })];
  const p = (await row(1)).proposals;
  assert.strictEqual(p.length, 1);
  assert.strictEqual(p[0].link, undefined, "the track has a Free DL already");
  core.STATE.libraries[0].playlist.tracks = [track(1, "Velour - Glass Lanterns", { purchase_url: SHOP, purchase_title: "Buy" })];
  assert.strictEqual((await row(1)).proposals, undefined);
});

test("a link-lookups.json that does not parse counts as empty", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-lookups-broken-"));
  tmps.push(tmp);
  fs.writeFileSync(path.join(tmp, "link-lookups.json"), "{ not json");
  core.init(tmp, false);
  assert.strictEqual(lookups.looked(1), undefined);
  assert.deepStrictEqual(lookups.proposals(1), []);
  lookups.setLooked(1, { at: 1, sig: "s" });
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

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "bandcamp.com" || u.hostname.endsWith(".bandcamp.com")) return bandcampAnswer(u, init);
  if (u.hostname === "api-v2.soundcloud.com") return answer({});
  throw new Error("a test must not reach " + u.hostname);
};
bandcamp.setGap(0);
function world(pages, refuse = 0) { BC.pages = pages; BC.refuse = refuse; BC.calls = 0; bandcamp.forget(); }

const wanted = (artist, title, extra = {}) => ({ id: 1, artist, title, names: [artist, "uploader"], dur: 300, prio: 0,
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
  const of = (id) => list.find((w) => w.id === id);
  assert.deepStrictEqual(of(1).labels, ["Night Shift"]);
  assert.deepStrictEqual(of(2).labels, []);
  assert.deepStrictEqual(of(3).labels, []);
  assert.strictEqual(of(1).raw, "Velour - Tidewater [Night Shift]");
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
  lookups.say(1, r.maybe[0].url, "no");
  world(pages);
  assert.deepStrictEqual((await search(w)).maybe, []);
});

test("Bandcamp: another length and another version say so; nothing to buy means no link", async () => {
  reset();
  const title = "Glass Lanterns In The Fog";
  world([{ id: 15, name: "Velour", host: "velour.bandcamp.com", tracks: [{ id: 150, title, dur: 900, buy: false }] }]);
  let r = await search(wanted("Velour", title));
  assert.deepStrictEqual(r.maybe.map((p) => [p.why, p.link]), [["length", undefined]]);
  world([{ id: 15, name: "Velour", host: "velour.bandcamp.com", tracks: [{ id: 151, title: title + " (Marrow Remix)" }] }]);
  r = await search(wanted("Velour", title));
  assert.strictEqual(r.hit, null);
  assert.deepStrictEqual(r.maybe.map((p) => p.why), ["version"]);
});

(async () => {
  for (const t of pending) await t();
  globalThis.fetch = realFetch;
  core.shutdown();
  for (const d of tmps) fs.rmSync(d, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
