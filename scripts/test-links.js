/* Offline checks of a track's Free DL / Buy links (trackLinks and friends in src/core.ts).
 *
 *   npm run test:links
 *
 * The state is a fresh one in a temp folder; the track is a synthetic api-v2 object from
 * scripts/fixtures (nothing is fetched). The case behind it: the uploader's purchase button (the
 * cart icon, purchase_url) points at a gate that is gone, while the page's "Free Download" banner
 * (the release card under the player) holds the working link. The card is also looked up over
 * SoundCloud's GraphQL (TrackBuyModuleByPermalink); scripts/fixtures/sc-graph-buy-module.json is an
 * answer of the shape SoundCloud gives (its link without a scheme), handed in through a stand-in fetch. */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const core = require("../dist/core");

let failed = 0, passed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try { await fn(); passed++; console.log("ok   " + name); }
    catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
  });
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-links-"));
core.init(tmp, false);

const api = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "sc-track-dead-buy-link.json"), "utf8"));
const track = core.trackFromApi(api, 0);
const BUY = api.purchase_url;                                 // the dead gate behind the cart icon
const CARD = "https://www.dropbox.com/scl/fi/abc123/Glass-Lanterns-Trance-Edit.wav?dl=0";   // the banner's link
const tid = String(track.id);
const free = (links) => links.filter((l) => l.kind === "free");

function reset(extra = {}) {
  core.STATE.libraries = [{ id: "lib1", dir: "", url: "https://soundcloud.com/velourstatic/sets/test", playlist: { title: "Test", url: "", tracks: [{ ...track, ...extra }] } }];
  core.STATE.sc_card = {};
  core.STATE.dl_dead = {};
}

test("the fixture's purchase button is read as a Free DL (a gate titled Free Download)", () => {
  reset();
  assert.strictEqual(track.buy_url, BUY);
  const f = free(core.trackLinks(track));
  assert.deepStrictEqual(f.map((l) => l.url), [BUY]);
});

test("the release card's link (the Free Download banner) wins over the purchase button", async () => {
  reset();
  const changed = await core.scCardSeen("/velourstatic/glass-lanterns-trance-edit", "Glass Lanterns (Trance Edit)", [
    ["https://www.instagram.com/velourstatic", "Instagram"],
    ["https://gate.sc?url=" + encodeURIComponent(CARD) + "&token=x", "Free Download"],
  ]);
  assert.ok(changed, "the card was kept for the track");
  assert.strictEqual(core.STATE.sc_card[tid].url, CARD);
  const f = free(core.linksOf(track.id));
  assert.deepStrictEqual(f.map((l) => l.url), [CARD]);
  assert.strictEqual(f[0].direct, "dropbox");
  // the purchase button is still one of the track's free links (a mark on it stays valid)
  assert.ok(core.trackFreeUrls(core.STATE.libraries[0].playlist.tracks[0]).includes(BUY));
});

test("a purchase button marked dead makes way for the banner's link", async () => {
  reset();
  await core.setDlDead({ id: tid, url: BUY });
  assert.deepStrictEqual(core.STATE.dl_dead[tid].urls, [BUY]);
  assert.deepStrictEqual(free(core.linksOf(track.id)), [], "no other free link yet: none shown");
  core.STATE.sc_card = { [tid]: { url: CARD, title: "Free Download", at: Date.now() } };
  assert.deepStrictEqual(free(core.linksOf(track.id)).map((l) => l.url), [CARD]);
});

test("a dead purchase button makes way for a free link in the description too", () => {
  reset({ desc_links: [["https://hypeddit.com/velourstatic/glass-lanterns-v2", "FREE DOWNLOAD: https://hypeddit.com/velourstatic/glass-lanterns-v2", ""]] });
  const t = core.STATE.libraries[0].playlist.tracks[0];
  // without a mark the purchase button comes first (a tie keeps the first)
  assert.deepStrictEqual(free(core.trackLinks(t)).map((l) => l.url), [BUY]);
  core.STATE.dl_dead = { [tid]: { urls: [BUY], at: 1 } };
  assert.deepStrictEqual(free(core.linksOf(track.id)).map((l) => l.url), ["https://hypeddit.com/velourstatic/glass-lanterns-v2"]);
});

test("a banner that only sells is no Free DL, and the dead gate stays hidden", () => {
  reset();
  core.STATE.sc_card = { [tid]: { url: "https://velourstatic.bandcamp.com/track/glass-lanterns", title: "Buy", at: 1 } };
  core.STATE.dl_dead = { [tid]: { urls: [BUY], at: 1 } };
  const links = core.linksOf(track.id);
  assert.deepStrictEqual(free(links), []);
  assert.deepStrictEqual(links.filter((l) => l.kind === "buy").map((l) => l.url), ["https://velourstatic.bandcamp.com/track/glass-lanterns"]);
});

test("a mark on a link the track no longer has is refused", async () => {
  reset();
  await assert.rejects(core.setDlDead({ id: tid, url: "https://hypeddit.com/someone/else" }), /not a free download link/);
});

test("SoundCloud's own download button beats the release card", () => {
  reset({ sc_dl: true });
  core.STATE.sc_card = { [tid]: { url: "https://gaterush.me/xYz123", title: "Free Download", at: 1 } };
  const f = free(core.linksOf(track.id));
  assert.deepStrictEqual(f.map((l) => l.url), [track.url]);
  assert.strictEqual(f[0].sc_dl, true);
});

test("a direct file link in the description beats the release card's gate", () => {
  const FILE = "https://www.dropbox.com/s/q1w2e3/Glass%20Lanterns.wav?dl=0";
  reset({ desc_links: [[FILE, "Free WAV: " + FILE, ""]] });
  core.STATE.sc_card = { [tid]: { url: "https://gaterush.me/xYz123", title: "Free Download", at: 1 } };
  const f = free(core.linksOf(track.id));
  assert.deepStrictEqual(f.map((l) => l.url), [FILE]);
  assert.strictEqual(f[0].direct, "dropbox");
});

test("the release card's gate beats the purchase button's gate", () => {
  reset();
  core.STATE.sc_card = { [tid]: { url: "https://gaterush.me/xYz123", title: "Free Download", at: 1 } };
  assert.deepStrictEqual(free(core.linksOf(track.id)).map((l) => l.url), ["https://gaterush.me/xYz123"]);
});

test("a card link without a scheme (as the storefront keeps it) is read as https", async () => {
  reset();
  const changed = await core.scCardSeen("/velourstatic/glass-lanterns-trance-edit", "Glass Lanterns (Trance Edit)", [
    ["gaterush.me/xYz123", "Free Download"],
  ]);
  assert.ok(changed);
  assert.strictEqual(core.STATE.sc_card[tid].url, "https://gaterush.me/xYz123");
  // wrapped by SoundCloud's redirect, still without a scheme
  reset();
  await core.scCardSeen("/velourstatic/glass-lanterns-trance-edit", "Glass Lanterns (Trance Edit)", [
    ["https://gate.sc?url=" + encodeURIComponent("gaterush.me/xYz123"), "Free Download"],
  ]);
  assert.strictEqual(core.STATE.sc_card[tid].url, "https://gaterush.me/xYz123");
});

const GQL = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "sc-graph-buy-module.json"), "utf8"));

test("the GraphQL buy module's card: scheme-less link, FREE price", () => {
  const c = core.buyModuleCard(GQL);
  assert.deepStrictEqual(c, { url: "https://gaterush.me/xYz123", title: "Free Download", kind: "free" });
  assert.strictEqual(core.buyModuleCard({ data: { resolvePermalink: { __typename: "Track", buyModule: null } } }), null);
  assert.strictEqual(core.buyModuleCard({ data: { resolvePermalink: null } }), null);
  assert.strictEqual(core.buyModuleCard({ data: { resolvePermalink: { buyModule: { item: { link: "javascript:alert(1)", linkTitle: "Free" } } } } }), null);
  // a shop's button only says Download: the FREE price makes it a free link
  const shop = core.buyModuleCard({ data: { resolvePermalink: { buyModule: { item: { link: "https://www.beatport.com/track/x/1", linkTitle: "Download", price: "FREE" } } } } });
  assert.strictEqual(shop.kind, "free");
  assert.strictEqual(core.scPermalink(track.url), "velourstatic/glass-lanterns-trance-edit");
  assert.strictEqual(core.scPermalink("https://soundcloud.com/velourstatic/sets/x"), "");
  assert.strictEqual(core.scPermalink("https://soundcloud.com/velourstatic/glass-lanterns/s-AbC123"), "");
});

test("a Missing track whose only free link is dead gets its card from GraphQL, once", async () => {
  reset();
  core.STATE.dl_dead = { [tid]: { urls: [BUY], at: 1 } };
  const calls = [];
  core.setScGraphFetch(async (body) => { calls.push(JSON.parse(body)); return GQL; }, 0);
  // a track with a free link of its own besides the purchase button is not looked up
  const other = { ...track, id: 9100000002, url: "https://soundcloud.com/velourstatic/other",
    desc_links: [["https://hypeddit.com/velourstatic/other", "FREE DOWNLOAD: https://hypeddit.com/velourstatic/other", ""]] };
  core.STATE.libraries[0].playlist.tracks.push(other);
  const r = await core.scBuyLookup({ ids: [track.id, other.id] });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].operationName, "TrackBuyModuleByPermalink");
  assert.deepStrictEqual(calls[0].variables, { permalink: "velourstatic/glass-lanterns-trance-edit" });
  assert.strictEqual(r.changed, 1);
  assert.ok(r.view && r.view.ready, "the fresh view comes along");
  assert.deepStrictEqual(free(core.linksOf(track.id)).map((l) => l.url), ["https://gaterush.me/xYz123"]);
  // looked up already (this week, the same dead links): not again
  core.STATE.sc_card = {};
  const again = await core.scBuyLookup({ ids: [track.id] });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(again.looked, 0);
  assert.ok(fs.existsSync(path.join(tmp, "sc-buy-lookups.json")));
});

test("a track whose only free link is the purchase button's gate (not marked) is looked up; the card wins", async () => {
  reset();
  // a working free link of another kind: not looked up
  const other = { ...track, id: 9100000003, url: "https://soundcloud.com/velourstatic/other-two",
    desc_links: [["https://hypeddit.com/velourstatic/other-two", "FREE DOWNLOAD: https://hypeddit.com/velourstatic/other-two", ""]] };
  core.STATE.libraries[0].playlist.tracks.push(other);
  const calls = [];
  core.setScGraphFetch(async (body) => { calls.push(JSON.parse(body)); return GQL; }, 0);
  assert.deepStrictEqual(free(core.linksOf(track.id)).map((l) => l.url), [BUY]);
  const r = await core.scBuyLookup({ ids: [track.id, other.id] });
  assert.deepStrictEqual(calls.map((c) => c.variables.permalink), ["velourstatic/glass-lanterns-trance-edit"]);
  assert.strictEqual(r.changed, 1);
  assert.deepStrictEqual(free(core.linksOf(track.id)).map((l) => l.url), ["https://gaterush.me/xYz123"]);
  // the purchase button stays one of its free links (a mark on it still counts)
  assert.ok(core.trackFreeUrls(core.STATE.libraries[0].playlist.tracks[0]).includes(BUY));
  core.setScGraphFetch(null);
});

test("a refused GraphQL lookup changes nothing and stays quiet", async () => {
  reset();
  core.STATE.dl_dead = { [tid]: { urls: [BUY, "x"], at: 1 } };   // another dead set: looked up again
  let n = 0;
  core.setScGraphFetch(async () => { n++; throw new Error("graph.soundcloud.com answered 401"); }, 0);
  const r = await core.scBuyLookup({ ids: [track.id] });
  assert.strictEqual(n, 1);
  assert.deepStrictEqual(r, { looked: 0, changed: 0 });
  assert.deepStrictEqual(core.STATE.sc_card, {});
  // paused after a failure: no request at all
  await core.scBuyLookup({ ids: [track.id] });
  assert.strictEqual(n, 1);
  core.setScGraphFetch(null);
});

(async () => {
  for (const run of pending) await run();
  // the database stays open (and locked) until shutdown: Windows can't delete it before
  core.shutdown();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
  catch { console.log("(temp folder left: " + tmp + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
