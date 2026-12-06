/* Offline checks of a track's Free DL / Buy links (trackLinks and friends in src/core.ts).
 *
 *   npm run test:links
 *
 * The state is a fresh one in a temp folder; the track is a synthetic api-v2 object from
 * scripts/fixtures (nothing is fetched). The case behind it: the uploader's purchase button (the
 * cart icon, purchase_url) points at a gate that is gone, while the page's "Free Download" banner
 * (the release card under the player) holds the working link. */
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

(async () => {
  for (const run of pending) await run();
  // the database stays open (and locked) until shutdown: Windows can't delete it before
  core.shutdown();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
  catch { console.log("(temp folder left: " + tmp + ")"); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
