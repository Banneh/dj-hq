/* Offline checks of the link searches: what src/lookups.ts keeps and how it reaches a row.
 *
 *   npm run test:lookups
 *
 * The state is a fresh one in a temp folder, nothing is fetched and the SoundCloud client_id is "test". */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const core = require("../dist/core");
const lookups = require("../dist/lookups");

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

(async () => {
  for (const t of pending) await t();
  core.shutdown();
  for (const d of tmps) fs.rmSync(d, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
