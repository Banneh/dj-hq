/* Offline checks of a track's Free DL / Buy links (trackLinks and friends in src/core.ts), and of the
 * SoundCloud account's state (core.scSession, POST /api/sc/status and the Discover page's reading of it).
 *
 *   npm run test:links
 *
 * The state is a fresh one in a temp folder; the track is a synthetic api-v2 object from
 * scripts/fixtures (nothing is fetched). The case behind it: the uploader's purchase button (the
 * cart icon, purchase_url) points at a gate that is gone, while the page's "Free Download" banner
 * (the release card under the player) holds the working link. The card is also looked up over
 * SoundCloud's GraphQL (TrackBuyModuleByPermalink); scripts/fixtures/sc-graph-buy-module.json is an
 * answer of the shape SoundCloud gives (its link without a scheme), handed in through a stand-in fetch.
 * The account part answers SoundCloud's `me` through a stand-in transport (made-up tokens, never a real
 * session), runs the token provider (src/sctoken.ts) over a stand-in cookie store and a fake clock, and runs
 * the real server, with that provider behind its view, against web/pages/discover.js in a node vm with a
 * fake DOM. */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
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
/** every view lists the downloads folder: an empty one of the test's own, never this computer's */
const ownDownloads = (dir) => { core.STATE.inbox_dir = path.join(dir, "downloads"); fs.mkdirSync(core.STATE.inbox_dir); };
ownDownloads(tmp);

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

// ---------- the SoundCloud account: who a session token is (core.scSession) ----------
/** SoundCloud's `me` as a stand-in transport answers it (status, body) */
const meAnswer = (status, body) => async () => ({ status, body: typeof body === "string" ? body : JSON.stringify(body) });
const ME = { id: 7, username: "DJ You", permalink: "djyou", avatar_url: "" };
let tokenN = 0;
const freshToken = () => "made-up-token-" + (++tokenN);   // scMe caches per token
async function sessionOf(answer) {
  core.STATE.client_id = core.STATE.client_id || "made-up-client";   // nothing is scraped
  core.setScTransport(answer);
  try { return await core.scSession({ state: "token", token: freshToken() }); } finally { core.setScTransport(null); }
}

test("scSession: a user read is signed in; no session for sure or a 401 is signed out", async () => {
  assert.deepStrictEqual(await core.scSession({ state: "none" }), { session: "out" });
  const r = await sessionOf(meAnswer(200, ME));
  assert.strictEqual(r.session, "in");
  assert.strictEqual(r.me.id, 7);
  assert.deepStrictEqual(await sessionOf(meAnswer(401, "")), { session: "out" });
});

test("scSession: a user that could not be read is unavailable, never signed out", async () => {
  // the page could not send the request (offline), a request that throws, a server error, a refusal, a body without a user
  const cases = [
    [async () => ({ status: 0, body: "net::ERR_INTERNET_DISCONNECTED" }), "sc_page_failed"],
    [async () => { throw Object.assign(new Error("fetch failed"), { code: "sc_offline" }); }, "sc_offline"],
    [async () => { throw new Error("socket hang up"); }, "sc_offline"],
    [meAnswer(503, "busy"), "sc_status_detail"],
    [meAnswer(403, ""), "sc_refused"],
    [meAnswer(200, {}), "not_signed_in"],
  ];
  for (const [answer, code] of cases) {
    const r = await sessionOf(answer);
    assert.deepStrictEqual(r, { session: "unavailable", code }, JSON.stringify(r));
  }
});

test("scSession: a session the provider could not read is unavailable, never signed out", async () => {
  for (const code of ["sc_cookies_unreadable", "sc_renew_timeout", "sc_renew_failed"])
    assert.deepStrictEqual(await core.scSession({ state: "unavailable", code, error: "x" }), { session: "unavailable", code });
});

// ---------- the token provider (src/sctoken.ts) with a stand-in cookie store and a fake clock ----------
const { scTokens } = require("../dist/sctoken");
/** a JWT-shaped made-up token that expires at `exp` (unix seconds) */
const jwt = (exp) => "made-up." + Buffer.from(JSON.stringify({ exp })).toString("base64url") + ".sig";
const T0 = 1800000000000;   // the fake clock's start (ms)
/** a stand-in cookie store: `cookies` by name, `fail` makes every read throw; `tick(ms)` runs on each wait;
 *  `renewWith` stands in for loading the page (counted). Nothing here can reach a real session. */
function jar(cookies = {}) {
  const j = { cookies, fail: null, reads: 0, renews: 0, clock: T0, tick: null, renewWith: null };
  j.deps = {
    cookies: async (name) => { j.reads++; if (j.fail) throw j.fail; return [...(j.cookies[name] || [])]; },
    renew: () => { j.renews++; return j.renewWith ? j.renewWith() : undefined; },
    now: () => j.clock,
    sleep: async (ms) => { j.clock += ms; if (j.tick) j.tick(j.clock - T0); },
  };
  return j;
}
const snapshot = (j) => JSON.stringify(j.cookies);

test("token provider: a cookie store that cannot be read is unavailable, not no session", async () => {
  const j = jar({ oauth_token: ["made-up-live"], oauth_refresh_token: ["made-up-refresh"] });
  const before = snapshot(j);
  j.fail = new Error("cookie store is locked");
  const r = await scTokens(j.deps).token();
  assert.deepStrictEqual(r, { state: "unavailable", code: "sc_cookies_unreadable", error: "cookie store is locked" }, JSON.stringify(r));
  assert.strictEqual(j.renews, 0, "no renewal on a store that cannot be read");
  assert.strictEqual(snapshot(j), before, "the cookies were changed");
  // also with no cookies behind it: what the store holds is unknown
  const k = jar({}); k.fail = new Error("IO error");
  const rk = await scTokens(k.deps).token();
  assert.deepStrictEqual([rk && rk.state, rk && rk.code], ["unavailable", "sc_cookies_unreadable"], JSON.stringify(rk));
});

test("token provider: a refresh cookie but no access token within the limit is unavailable, and recovers", async () => {
  const j = jar({ oauth_refresh_token: ["made-up-refresh"] });
  const p = scTokens(j.deps);
  const r = await p.token();
  assert.deepStrictEqual(r, { state: "unavailable", code: "sc_renew_timeout" }, JSON.stringify(r));
  assert.strictEqual(j.renews, 1);
  assert.ok(j.clock - T0 >= 20000, "gave up before the limit: " + (j.clock - T0));
  assert.deepStrictEqual(j.cookies, { oauth_refresh_token: ["made-up-refresh"] }, "the cookies were changed");
  // within the minute after: no second wait, still unavailable (read again from the cookies)
  const r2 = await p.token();
  assert.deepStrictEqual([r2 && r2.state, r2 && r2.code, j.renews], ["unavailable", "sc_renew_timeout", 1], JSON.stringify(r2));
  // the connection is back and the page renewed it: the session is there
  const fresh = jwt(Math.floor(j.clock / 1000) + 86400);
  j.cookies.oauth_token = [fresh];
  assert.deepStrictEqual(await p.token(), { state: "token", token: fresh });
  // an expired access token with the refresh cookie, and the renewal brings nothing: unavailable as well
  const k = jar({ oauth_token: [jwt(Math.floor(T0 / 1000) - 3600)], oauth_refresh_token: ["made-up-refresh"] });
  const rk = await scTokens(k.deps).token();
  assert.deepStrictEqual([rk && rk.state, rk && rk.code], ["unavailable", "sc_renew_timeout"], JSON.stringify(rk));
});

test("token provider: a renewal that fails is unavailable with its reason", async () => {
  // the page cannot be made at all
  const j = jar({ oauth_refresh_token: ["made-up-refresh"] });
  j.renewWith = () => { throw new Error("view could not be created"); };
  const r = await scTokens(j.deps).token();
  assert.deepStrictEqual(r, { state: "unavailable", code: "sc_renew_failed", error: "view could not be created" }, JSON.stringify(r));
  // the page fails to load (offline)
  const k = jar({ oauth_refresh_token: ["made-up-refresh"] });
  k.renewWith = () => Promise.reject(new Error("ERR_INTERNET_DISCONNECTED (-106) loading 'https://soundcloud.com/discover'"));
  const rk = await scTokens(k.deps).token();
  assert.deepStrictEqual([rk && rk.state, rk && rk.code], ["unavailable", "sc_renew_failed"], JSON.stringify(rk));
  assert.ok(/ERR_INTERNET_DISCONNECTED/.test(rk.error), rk.error);
  assert.deepStrictEqual(k.cookies, { oauth_refresh_token: ["made-up-refresh"] }, "the cookies were changed");
  // the store fails while the renewal waits: the reading after it says so
  const m = jar({ oauth_refresh_token: ["made-up-refresh"] });
  m.tick = (ms) => { if (ms >= 1000) m.fail = new Error("store gone"); };
  const rm = await scTokens(m.deps).token();
  assert.deepStrictEqual([rm && rm.state, rm && rm.code], ["unavailable", "sc_cookies_unreadable"], JSON.stringify(rm));
});

test("token provider: no session or refresh cookie at all is no session, at once", async () => {
  const j = jar({});
  assert.deepStrictEqual(await scTokens(j.deps).token(), { state: "none" });
  assert.deepStrictEqual([j.renews, j.clock], [0, T0], "no renewal, no wait");
  // empty values count as none; a renewal that ends with nothing left (the page dropped the session) is none too
  assert.deepStrictEqual(await scTokens(jar({ oauth_token: [""], oauth_refresh_token: [""] }).deps).token(), { state: "none" });
  const k = jar({ oauth_refresh_token: ["made-up-refresh"] });
  k.tick = (ms) => { if (ms >= 2000) k.cookies = {}; };
  assert.deepStrictEqual(await scTokens(k.deps).token(), { state: "none" });
});

test("token provider: a token present is used; an expiring one is renewed by the page", async () => {
  const plain = jar({ oauth_token: ["made-up-plain-token"] });
  assert.deepStrictEqual(await scTokens(plain.deps).token(), { state: "token", token: "made-up-plain-token" });
  const live = jwt(Math.floor(T0 / 1000) + 7200), older = jwt(Math.floor(T0 / 1000) + 600);
  const two = jar({ oauth_token: [older, live] });
  assert.deepStrictEqual(await scTokens(two.deps).token(), { state: "token", token: live }, "the one that lives longest");
  assert.strictEqual(two.renews, 0);
  // expired, with a refresh cookie: the page brings a new one after 3 s
  const j = jar({ oauth_token: [jwt(Math.floor(T0 / 1000) - 10)], oauth_refresh_token: ["made-up-refresh"] });
  const renewed = jwt(Math.floor(T0 / 1000) + 86400);
  j.tick = (ms) => { if (ms >= 3000) j.cookies.oauth_token = [renewed]; };
  const p = scTokens(j.deps);
  const [a, b] = await Promise.all([p.token(), p.token()]);
  assert.deepStrictEqual([a, b], [{ state: "token", token: renewed }, { state: "token", token: renewed }]);
  assert.strictEqual(j.renews, 1, "one renewal at a time");
  assert.ok(j.clock - T0 < 20000);
});

// ---------- the same across the server and the page: POST /api/sc/status from the real route (scRoute) with a
// stand-in view, read by web/pages/discover.js in a vm (scStatusOk, scCheckSession after an unclear sign-out) ----------
const WEB = path.join(__dirname, "..", "web");
/** the page's own scripts in a vm (i18n, the dictionaries, app.js, shortcuts.js, pages/discover.js) with a fake DOM,
 *  its fetch sent to the real server on `port`; toasts are kept */
function discoverPage(port) {
  const vm = require("vm");
  const el = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getAttribute: () => null,
    removeAttribute() {}, hasAttribute: () => false, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    appendChild: (c) => c, remove() {}, contains: () => false, closest: () => null, focus() {}, innerHTML: "", textContent: "" });
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const ctx = {
    document: { documentElement: el(), body: el(), hidden: false, activeElement: null, addEventListener() {}, removeEventListener() {},
      querySelector: () => null, querySelectorAll: () => [], createElement: () => el(), getElementById: () => null },
    localStorage: storage, sessionStorage: storage, console, URL, setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: { language: "en", languages: ["en"], platform: "MacIntel", userAgent: "node" },
    location: { search: "", href: `http://127.0.0.1:${port}/`, hostname: "127.0.0.1", reload() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }), requestAnimationFrame: (f) => setTimeout(f, 0),
    addEventListener() {}, removeEventListener() {},
    fetch: (u, init) => fetch(String(u).startsWith("/") ? `http://127.0.0.1:${port}${u}` : u, init),
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const index = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
  const langs = [...index.matchAll(/<script src="(lang\/[^"]+)"><\/script>/g)].map((m) => m[1]);
  for (const f of ["i18n.js", ...langs, "app.js", "shortcuts.js", "pages/discover.js"]) vm.runInContext(fs.readFileSync(path.join(WEB, f), "utf8"), ctx, { filename: "web/" + f });
  const P = { toasts: [] };
  ctx.__P = P;
  vm.runInContext(`I18N.init('en'); toast = (m) => { __P.toasts.push(String(m)); }; render = () => {}; APP = Object.assign(APP, { sc: true });`, ctx);
  P.run = (code) => vm.runInContext(code, ctx);
  return P;
}

// the player bar's link with "undefined" for the artist (core.scRepairBarUrl, used by the view's nowPlaying)
{
  const bad = "https://soundcloud.com/undefined/night-drive";
  const badge = { url: bad, title: "Night Drive", artist: "Velour Static" };
  test("scRepairBarUrl: a link with a real artist stays as it is, and the last repair is kept", () => {
    const last = { bad, title: "Night Drive", artist: "Velour Static", good: "https://soundcloud.com/velourstatic/night-drive" };
    const r = core.scRepairBarUrl({ ...badge, url: "https://soundcloud.com/velourstatic/night-drive" }, ["https://soundcloud.com/other/night-drive"], last);
    assert.deepStrictEqual(r, { url: "https://soundcloud.com/velourstatic/night-drive", repaired: false, fix: last });
  });
  test("scRepairBarUrl: exactly one soundcloud.com page with the same last segment repairs it", () => {
    const r = core.scRepairBarUrl(badge, [null, "https://soundcloud.com/velourstatic/Night-Drive?in=x#t=3", "https://soundcloud.com/velourstatic/night-drive",
      "https://evil.example/velourstatic/night-drive", "https://soundcloud.com/discover"], null);
    assert.deepStrictEqual(r, { url: "https://soundcloud.com/velourstatic/Night-Drive", repaired: true,
      fix: { bad, title: "Night Drive", artist: "Velour Static", good: "https://soundcloud.com/velourstatic/Night-Drive" } });
  });
  test("scRepairBarUrl: two artists with the same track slug repair nothing and drop the last repair", () => {
    const last = { bad, title: "Night Drive", artist: "Velour Static", good: "https://soundcloud.com/velourstatic/night-drive" };
    const r = core.scRepairBarUrl(badge, ["https://soundcloud.com/velourstatic/night-drive", "https://soundcloud.com/someoneelse/night-drive"], last);
    assert.deepStrictEqual(r, { url: bad, repaired: false, fix: null, unresolved: true });
  });
  test("scRepairBarUrl: no candidate keeps the last repair only for the very same badge", () => {
    const last = { bad, title: "Night Drive", artist: "Velour Static", good: "https://soundcloud.com/velourstatic/night-drive" };
    assert.deepStrictEqual(core.scRepairBarUrl(badge, ["https://soundcloud.com/discover"], last), { url: last.good, repaired: true, fix: last });
    // the same broken link, another artist's track of the same name now: the old repair is not used
    assert.deepStrictEqual(core.scRepairBarUrl({ ...badge, artist: "Someone Else" }, [], last), { url: bad, repaired: false, fix: null, unresolved: true });
    assert.deepStrictEqual(core.scRepairBarUrl({ ...badge, title: "Night Drive (Edit)" }, [], last), { url: bad, repaired: false, fix: null, unresolved: true });
    assert.deepStrictEqual(core.scRepairBarUrl(badge, [], null), { url: bad, repaired: false, fix: null, unresolved: true });
  });
  test("src/main.ts: the check runs after the waits, right before the request", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "src", "main.ts"), "utf8");
    const from = src.indexOf("async api(method, url, headers, body, before)");
    assert.ok(from >= 0);
    const api = src.slice(from), send = api.indexOf("executeJavaScript(code"), check = api.indexOf("await before()");
    assert.ok(send > 0);
    const wait = api.slice(0, send).lastIndexOf("await scCaptcha()");
    assert.ok(wait > 0 && check > wait && check < send, JSON.stringify({ wait, check, send }));
  });
  test("scBadgeMatches: title, and artist when the badge has one, with spaces and case dropped", () => {
    const t = { url: "", id: 1, title: "Night  Drive ", user: "Velour Static", dur: 0, art: "" };
    assert.strictEqual(core.scBadgeMatches(t, { title: "night drive", artist: " velour   static" }), true);
    assert.strictEqual(core.scBadgeMatches(t, { title: "Night Drive", artist: "" }), true);
    assert.strictEqual(core.scBadgeMatches(t, { title: "Night Drive", artist: "Someone Else" }), false);
    assert.strictEqual(core.scBadgeMatches(t, { title: "Day Drive", artist: "Velour Static" }), false);
  });
}

/** run one check at once (the server part runs after the others) */
async function now(name, fn) {
  try { await fn(); passed++; console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
}

/** POST /api/sc/remove with a stand-in SoundCloud: the library it was meant for, and the cached likes after it.
 *  Every https request is answered here, none leaves the computer. */
async function removalChecks({ port, view }) {
  const raw = (id, name) => ({ id, kind: "track", title: name, permalink_url: "https://soundcloud.com/velourstatic/" + name,
    duration: 200000, user: { username: "velourstatic" } });
  const A = raw(901, "first"), B = raw(902, "second"), C = raw(900, "zeroth"), D = raw(903, "third");
  // a playlist of the signed-in user (id 7): SoundCloud's list of it, and the bodies of its PUTs
  const PL = "https://soundcloud.com/djyou/sets/warmup";
  let plIds = [900, 901, 902];
  const plBodies = [];
  let onPlRead = null;   // set: runs when SoundCloud's playlist is read for a write (the player may move on meanwhile)
  let onWriteWait = null;   // set: runs while a write waits for SoundCloud's page, before the request goes out
  const plAnswer = () => ({ id: 55, kind: "playlist", user_id: 7, user: { username: "DJ You" }, track_count: plIds.length, tracks: plIds.map((id) => ({ id })) });
  const writes = [], realFetch = global.fetch;
  let held = null;   // set: SoundCloud's likes list answers only once it resolves
  let likeIds = [901, 902], likesMore = false;   // SoundCloud's likes list (the writes below follow it); more: a page after it
  const answer = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  global.fetch = async (u, init) => {
    const url = new URL(String(u));
    if (url.hostname === "127.0.0.1") return realFetch(u, init);
    if (url.pathname === "/users/7/likes") {
      // the list as it was when asked: held, it lags behind the writes made meanwhile
      const collection = likeIds.map((id) => ({ track: { id } })), more = likesMore;
      await held;
      return answer({ collection, ...(more ? { next_href: "https://api-v2.soundcloud.com/users/7/likes?client_id=x&offset=1000" } : {}) });
    }
    if (url.pathname === "/tracks") return answer([A, B]);
    if (url.pathname === "/tracks/901") return answer(A);
    if (url.pathname === "/resolve" && url.searchParams.get("url") === PL) return answer(plAnswer());
    if (url.pathname === "/resolve") { const r = url.searchParams.get("url"); return answer(r.endsWith("/first") ? A : r.endsWith("/third") ? D : B); }
    throw new Error("unexpected request in a test: " + url.pathname);
  };
  assert.ok(path.resolve(core.inboxDir()) !== path.join(os.homedir(), "Downloads"), "the checks would list this computer's downloads");
  const post = async (route, body) => {
    const r = await realFetch(`http://127.0.0.1:${port}${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    return { status: r.status, body: await r.json() };
  };
  try {
    view.setToken("made-up-session-token-remove");
    view.answer(async (method, u, headers, body, before) => {
      const url = new URL(u), p = url.pathname;
      if (p === "/me") return { status: 200, body: JSON.stringify(ME) };
      if (method === "GET" && p === "/resolve" && url.searchParams.get("url") === PL) { if (onPlRead) onPlRead(); return { status: 200, body: JSON.stringify(plAnswer()) }; }
      if (onWriteWait) onWriteWait();
      if (before) await before();
      writes.push(method + " " + p);
      const like = p.match(/^\/users\/7\/track_likes\/(\d+)$/);
      if (like) { const id = Number(like[1]); likeIds = likeIds.filter((x) => x !== id); if (method === "PUT") likeIds.unshift(id); }
      if (method === "PUT" && p === "/playlists/55") { const ids = JSON.parse(body).playlist.tracks; plBodies.push(ids); plIds = ids; }
      return { status: 200, body: "{}" };
    });
    const row = (t) => core.trackFromApi(t, 0);
    core.STATE.libraries = [
      { id: "likes", dir: "", url: "https://soundcloud.com/djyou/likes", playlist: { title: "Likes", url: "", tracks: [row(A), row(B)] } },
      { id: "other", dir: "", url: "https://soundcloud.com/djyou/likes", playlist: { title: "Other", url: "", tracks: [row(A)] } },
    ];
    core.STATE.active = "likes";
    const liked = async () => (await post("/api/sc/likes")).body.tracks.map((t) => t.id);
    // first, while no likes are cached yet
    await now("POST /api/sc/remove: a likes read under way during it does not bring the track back", async () => {
      let release;
      held = new Promise((r) => { release = r; });
      assert.strictEqual(core.likedIdsCached(ME), null);   // the status poll's background read starts, and waits
      const r = await post("/api/sc/remove", { url: A.permalink_url });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      release(); held = null;
      assert.deepStrictEqual(await liked(), ["902"]);
      assert.strictEqual((await post("/api/sc/add", { url: A.permalink_url })).status, 200);
      writes.length = 0;
    });
    await now("POST /api/sc/remove: the first unforced read of Your Likes after it no longer lists the track", async () => {
      assert.deepStrictEqual(await liked(), ["901", "902"]);
      const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes" });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.deepStrictEqual(writes, ["DELETE /users/7/track_likes/901"]);
      assert.deepStrictEqual(await liked(), ["902"]);
      // Add puts it back, in the list too
      assert.strictEqual((await post("/api/sc/add", { url: A.permalink_url })).status, 200);
      assert.deepStrictEqual(await liked(), ["901", "902"]);
    });
    await now("POST /api/sc/remove: meant for a playlist that is no longer the active one, nothing is written", async () => {
      writes.length = 0;
      // the switch is queued ahead of the removal, as when the user picks another playlist right after the key
      const [sw, r] = await Promise.all([post("/api/library", { op: "select", id: "other" }),
        new Promise((done) => setTimeout(done, 20)).then(() => post("/api/sc/remove", { url: A.permalink_url, lib: "likes" }))]);
      assert.strictEqual(sw.body.active, "other");
      assert.deepStrictEqual([r.status, r.body.code], [500, "library_changed"], JSON.stringify(r.body));
      assert.deepStrictEqual(writes, []);
      assert.deepStrictEqual(core.STATE.libraries.map((l) => l.playlist.tracks.map((t) => t.id)), [["901", "902"], ["901"]]);
    });
    await now("POST /api/sc/remove: meant for a link the playlist no longer has, nothing is written", async () => {
      writes.length = 0;
      const lib = core.STATE.libraries[1], link = lib.url;
      lib.url = "https://soundcloud.com/djyou/likes?replaced";   // Change link keeps the library's id
      const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "other", link });
      assert.deepStrictEqual([r.status, r.body.code], [500, "library_changed"], JSON.stringify(r.body));
      assert.deepStrictEqual(writes, []);
      assert.strictEqual((await post("/api/sc/remove", { url: A.permalink_url, lib: "other", link: lib.url })).status, 200);
      assert.deepStrictEqual(writes, ["DELETE /users/7/track_likes/901"]);
    });
    // the track the key was pressed on (playing) against the one SoundCloud's player has now
    const lib0 = () => core.STATE.libraries[0];
    // the account likes A again (a no-op when it does: what counts is the account's likes, not a library's snapshot)
    const putBack = async () => { assert.strictEqual((await post("/api/sc/add", { url: A.permalink_url, lib: "likes" })).status, 200); writes.length = 0; };
    await now("POST /api/sc/remove with playing: another track playing in SoundCloud's page now, nothing is written", async () => {
      await post("/api/library", { op: "select", id: "likes" });
      await putBack();
      view.playing(async () => ({ url: B.permalink_url, title: "second", artist: "velourstatic", playing: true, at: 0, of: 0 }));
      const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes", playing: A.permalink_url });
      assert.deepStrictEqual([r.status, r.body.code], [500, "track_changed"], JSON.stringify(r.body));
      assert.deepStrictEqual(writes, []);
      assert.ok(lib0().playlist.tracks.some((t) => t.id === "901"));
    });
    await now("POST /api/sc/remove with playing: nothing playing now, nothing is written", async () => {
      writes.length = 0;
      view.playing(async () => null);
      const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes", playing: A.permalink_url });
      assert.deepStrictEqual([r.status, r.body.code], [500, "track_changed"], JSON.stringify(r.body));
      assert.deepStrictEqual(writes, []);
    });
    await now("POST /api/sc/remove with playing: the same track still playing (another case, a query, a slash), it is removed", async () => {
      writes.length = 0;
      view.playing(async () => ({ url: A.permalink_url.toUpperCase().replace("HTTPS", "https") + "/?in=x#t=1", title: "first", artist: "velourstatic", playing: true, at: 0, of: 0 }));
      const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes", playing: A.permalink_url });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.deepStrictEqual(writes, ["DELETE /users/7/track_likes/901"]);
      assert.strictEqual(r.body.sc_result.unchanged, undefined);
    });
    await now("POST /api/sc/remove with playing: it must name the track removed, and not be empty", async () => {
      await putBack();
      view.playing(async () => ({ url: B.permalink_url, title: "second", artist: "velourstatic", playing: true, at: 0, of: 0 }));
      for (const playing of [B.permalink_url, "", null, 5]) {
        const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes", playing });
        assert.deepStrictEqual([r.status, r.body.code], [500, "track_changed"], JSON.stringify(playing) + " " + JSON.stringify(r.body));
      }
      assert.deepStrictEqual(writes, []);
      view.playing(async () => null);
    });
    await now("POST /api/sc/remove with playing: a broken bar link nothing could repair stands for no track", async () => {
      const bad = "https://soundcloud.com/undefined/first";   // it would resolve to A, whatever the badge says
      view.playing(async () => ({ url: bad, title: "first", artist: "someone else", playing: true, at: 0, of: 0, unresolved: true }));
      const st = (await post("/api/sc/status")).body;
      assert.strictEqual(st.now.track, null, JSON.stringify(st.now));
      const r = await post("/api/sc/remove", { url: bad, lib: "likes", playing: bad });
      assert.deepStrictEqual([r.status, r.body.code], [500, "track_changed"], JSON.stringify(r.body));
      assert.deepStrictEqual(writes, []);
      view.playing(async () => null);
    });
    await now("POST /api/sc/remove: a second library on the same likes, its snapshot behind, writes nothing (no Undo that would like it)", async () => {
      await putBack();
      assert.strictEqual((await post("/api/sc/remove", { url: A.permalink_url, lib: "likes" })).status, 200);
      assert.deepStrictEqual(writes, ["DELETE /users/7/track_likes/901"]);
      writes.length = 0;
      await post("/api/library", { op: "select", id: "other" });
      const lib = core.activeLib();
      if (!lib.playlist.tracks.some((t) => t.id === "901")) lib.playlist.tracks.unshift(core.trackFromApi(A, 0));   // its snapshot still has A
      const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "other", link: lib.url });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.deepStrictEqual(writes, []);
      assert.strictEqual(r.body.sc_result.unchanged, true);
      assert.ok(!lib.playlist.tracks.some((t) => t.id === "901"), "the snapshot follows the account");
      await post("/api/library", { op: "select", id: "likes" });
    });
    await now("POST /api/sc/remove: a track not in the likes writes nothing and answers unchanged", async () => {
      writes.length = 0;
      view.playing(async () => null);
      const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes" });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.deepStrictEqual(writes, []);
      assert.strictEqual(r.body.sc_result.unchanged, true);
      await putBack();
    });
    await now("POST /api/sc/add and remove: a likes list changed on SoundCloud itself since it was read, the write goes", async () => {
      const rows = () => [A, B].map((t) => core.trackFromApi(t, 0));
      try {
        assert.ok((await liked()).includes("901"), "the cache does not list A, so this test proves nothing");
        likeIds = [902];   // unliked on SoundCloud
        writes.length = 0;
        assert.strictEqual((await post("/api/sc/add", { url: A.permalink_url, lib: "likes" })).status, 200);
        assert.deepStrictEqual(writes, ["PUT /users/7/track_likes/901"]);
        assert.strictEqual((await post("/api/sc/remove", { url: A.permalink_url, lib: "likes" })).status, 200);
        likeIds = [901, 902];   // liked again on SoundCloud
        lib0().playlist.tracks = rows();
        writes.length = 0;
        const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes" });
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert.deepStrictEqual(writes, ["DELETE /users/7/track_likes/901"]);
        assert.strictEqual(r.body.sc_result.unchanged, undefined);
      } finally { likeIds = [901, 902]; lib0().playlist.tracks = rows(); }
    });
    await now("POST /api/sc/remove: a track unliked on SoundCloud itself gets no Undo that would like it again", async () => {
      const rows = () => [A, B].map((t) => core.trackFromApi(t, 0));
      try {
        likeIds = [901, 902];
        await post("/api/sc/likes", { force: true });   // the cache lists A
        lib0().playlist.tracks = rows();
        likeIds = [902];   // unliked on SoundCloud: the cache and DJ HQ's list still have it
        writes.length = 0;
        const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes" });
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert.deepStrictEqual(writes, []);
        assert.deepStrictEqual([r.body.sc_result.unchanged, r.body.sc_result.undo], [true, undefined]);
        assert.deepStrictEqual(lib0().playlist.tracks.map((t) => t.id), ["902"]);
      } finally {
        likeIds = [901, 902];
        await post("/api/sc/likes", { force: true });
        lib0().playlist.tracks = rows();
      }
    });
    await now("POST /api/sc/remove: the account's last like, unliked on SoundCloud itself, gets no Undo", async () => {
      const rows = () => [A, B].map((t) => core.trackFromApi(t, 0));
      try {
        likeIds = [901];
        await post("/api/sc/likes", { force: true });   // the cache and DJ HQ's list have A
        lib0().playlist.tracks = rows();
        likeIds = [];   // an empty public list proves nothing: the unlike still goes
        writes.length = 0;
        const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes" });
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert.deepStrictEqual(writes, ["DELETE /users/7/track_likes/901"]);
        assert.deepStrictEqual([r.body.sc_result.unsure, r.body.sc_result.undo], [true, undefined]);
      } finally {
        likeIds = [901, 902];
        await post("/api/sc/likes", { force: true });
        lib0().playlist.tracks = rows();
      }
    });
    await now("POST /api/sc/add: a track liked on SoundCloud itself is no new addition, and keeps its date and place", async () => {
      const rows = (list) => list.map((t) => core.trackFromApi(t, 1000));
      const local = () => lib0().playlist.tracks.map((t) => [t.id, t.added]);
      const add = async (extra) => {
        writes.length = 0;
        const r = await post("/api/sc/add", { url: A.permalink_url, lib: "likes", like: false, ...extra });
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert.deepStrictEqual([r.body.sc_result.unchanged, writes], [true, []]);
      };
      try {
        likeIds = [902];
        await post("/api/sc/likes", { force: true });   // the cache lacks A
        likeIds = [902, 901];
        lib0().playlist.tracks = rows([B, A]);
        await add({});
        assert.deepStrictEqual(local(), [["902", 1000], ["901", 1000]]);
        // liked again on SoundCloud before the Undo, behind a newer like: the row goes back there, not on top
        const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes" });
        likeIds = [902, 901];
        await post("/api/sc/likes", { force: true });
        await add({ undo: r.body.sc_result.undo });
        assert.deepStrictEqual(local(), [["902", 1000], ["901", 1000]]);
      } finally {
        likeIds = [901, 902];
        await post("/api/sc/likes", { force: true });
        lib0().playlist.tracks = [A, B].map((t) => core.trackFromApi(t, 0));
      }
    });
    await now("POST /api/sc/status: liked is false only when the account's list says so for certain", async () => {
      const liked = async () => (await post("/api/sc/status")).body.now.liked;
      const read = async (ids, more) => { likeIds = ids; likesMore = more; await post("/api/sc/likes", { force: true }); };
      try {
        view.playing(async () => ({ url: A.permalink_url, title: "first", artist: "velourstatic", playing: true, at: 0, of: 0 }));
        await read([901, 902], false);
        assert.strictEqual(await liked(), true);
        await read([902], false);
        assert.strictEqual(await liked(), false);
        await read(Array.from({ length: 1000 }, (_, i) => 5000 + i), true);   // cut: an older like may be A
        assert.strictEqual(await liked(), null);
      } finally { view.playing(async () => null); await read([901, 902], false); }
    });
    await now("POST /api/sc/add with undo: sent again while the likes are being read, the track keeps its added time", async () => {
      const rows = () => [A, B].map((t) => core.trackFromApi(t, 0));
      const added = () => lib0().playlist.tracks.find((t) => t.id === "901").added;
      let release = null, reading = null;
      try {
        lib0().playlist.tracks = rows();
        lib0().playlist.tracks[0].added = 1000;
        const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes" });
        const undo = { url: A.permalink_url, lib: "likes", like: false, undo: r.body.sc_result.undo };
        assert.strictEqual(typeof undo.undo, "number", JSON.stringify(r.body.sc_result));
        assert.strictEqual((await post("/api/sc/add", undo)).status, 200);
        assert.strictEqual(added(), 1000);
        held = new Promise((done) => { release = done; });
        reading = core.scLikesCheck("made-up-session-token-remove", true);   // beside the server's queue
        await new Promise((done) => setTimeout(done, 20));
        writes.length = 0;
        assert.strictEqual((await post("/api/sc/add", undo)).status, 200);
        assert.deepStrictEqual(writes, ["PUT /users/7/track_likes/901"], "the list was known, so this test proves nothing");
        assert.strictEqual(added(), 1000);
      } finally {
        if (release) release();
        held = null;
        if (reading) await reading;
        lib0().playlist.tracks = rows();
      }
    });
    await now("POST /api/sc/remove: a likes list cut at 1,000 does not prove an older like is gone", async () => {
      const rows = (list) => list.map((t) => core.trackFromApi(t, 0));
      try {
        likeIds = Array.from({ length: 1000 }, (_, i) => 5000 + i); likesMore = true;
        assert.strictEqual((await post("/api/sc/likes", { force: true })).status, 200);
        lib0().playlist.tracks = rows([B, A]);
        writes.length = 0;
        const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes" });
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        assert.deepStrictEqual(writes, ["DELETE /users/7/track_likes/901"]);
        assert.strictEqual(typeof r.body.sc_result.undo, "number");
      } finally {
        likeIds = [901, 902]; likesMore = false;
        await post("/api/sc/likes", { force: true });
        lib0().playlist.tracks = rows([A, B]);
      }
    });
    await now("POST /api/sc/remove with playing: the account's likes say whether the key's track is liked, not DJ HQ's list", async () => {
      const rows = (list) => list.map((t) => core.trackFromApi(t, 0));
      const key = async () => {
        lib0().playlist.tracks = rows([B]);   // DJ HQ's list is behind: A is not in it
        writes.length = 0;
        const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "likes", playing: A.permalink_url });
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        return r.body.sc_result;
      };
      const cut = () => { likeIds = Array.from({ length: 1000 }, (_, i) => 5000 + i); likesMore = true; };
      let release = null, reading = null;
      try {
        view.playing(async () => ({ url: A.permalink_url, title: "first", artist: "velourstatic", playing: true, at: 0, of: 0 }));
        likeIds = [901, 902];
        await post("/api/sc/likes", { force: true });
        const first = await key();
        assert.deepStrictEqual([first.unchanged, typeof first.undo], [undefined, "number"]);   // also with no row in DJ HQ's list
        assert.deepStrictEqual(writes, ["DELETE /users/7/track_likes/901"]);
        // not liked any more: nothing is written
        assert.strictEqual((await key()).unchanged, true);
        assert.deepStrictEqual(writes, []);
        // a list cut at 1,000 can't tell: the unlike goes, but with nothing that says the track was liked there is no
        // Undo (it could like a track that never was)
        cut();
        await post("/api/sc/likes", { force: true });
        const older = await key();
        assert.deepStrictEqual([older.unchanged, older.unsure, older.undo], [undefined, true, undefined]);
        assert.deepStrictEqual(writes, ["DELETE /users/7/track_likes/901"]);
        // a read under way: the cached list that has the track is enough to send the unlike
        likeIds = [901, 902]; likesMore = false;
        await post("/api/sc/likes", { force: true });
        held = new Promise((done) => { release = done; });
        reading = core.scLikesCheck("made-up-session-token-remove", true);   // beside the server's queue
        await new Promise((done) => setTimeout(done, 20));
        const going = await key();
        assert.deepStrictEqual([going.unchanged, going.unsure, typeof going.undo], [undefined, undefined, "number"]);
        assert.deepStrictEqual(writes, ["DELETE /users/7/track_likes/901"]);
      } finally {
        if (release) release();
        held = null;
        if (reading) await reading;
        view.playing(async () => null);
        likeIds = [901, 902]; likesMore = false;
        await post("/api/sc/likes", { force: true });
        lib0().playlist.tracks = rows([A, B]);
      }
    });
    await now("POST /api/sc/remove and add on a playlist: the removal answers the track's place, add with at puts it back there", async () => {
      const row = (t) => core.trackFromApi(t, 0);
      core.STATE.libraries.push({ id: "warmup", dir: "", url: PL, playlist: { title: "Warm-up", url: PL, tracks: [row(C), row(A), row(B)] } });
      await post("/api/library", { op: "select", id: "warmup" });
      writes.length = 0;
      const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "warmup", link: PL });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.strictEqual(r.body.sc_result.at, 1);
      assert.deepStrictEqual(plBodies, [[900, 902]]);
      const a = await post("/api/sc/add", { url: A.permalink_url, lib: "warmup", link: PL, like: false, at: 1 });
      assert.strictEqual(a.status, 200, JSON.stringify(a.body));
      assert.deepStrictEqual(plBodies, [[900, 902], [900, 901, 902]]);
      assert.deepStrictEqual(writes, ["PUT /playlists/55", "PUT /playlists/55"]);
      assert.deepStrictEqual(core.activeLib().playlist.tracks.map((t) => t.id), ["900", "901", "902"]);
      // a removal of a track SoundCloud's list does not have: no PUT, unchanged, no place
      const u = await post("/api/sc/remove", { url: D.permalink_url, lib: "warmup", link: PL });
      assert.strictEqual(u.status, 200, JSON.stringify(u.body));
      assert.strictEqual(u.body.sc_result.unchanged, true);
      assert.strictEqual(u.body.sc_result.at, undefined);
      assert.strictEqual(plBodies.length, 2);
    });
    await now("POST /api/sc/remove with playing: the player moving on while the playlist is read writes nothing", async () => {
      const playingA = async () => ({ url: A.permalink_url, title: "first", artist: "velourstatic", playing: true, at: 0, of: 0 });
      view.playing(playingA);
      onPlRead = () => view.playing(async () => ({ url: B.permalink_url, title: "second", artist: "velourstatic", playing: true, at: 0, of: 0 }));
      try {
        const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "warmup", link: PL, playing: A.permalink_url });
        assert.deepStrictEqual([r.status, r.body.code], [500, "track_changed"], JSON.stringify(r.body));
        assert.strictEqual(plBodies.length, 2, "a PUT was sent");
        assert.deepStrictEqual(core.activeLib().playlist.tracks.map((t) => t.id), ["900", "901", "902"]);
      } finally { onPlRead = null; }
      // still A after the read: it goes
      view.playing(playingA);
      const ok = await post("/api/sc/remove", { url: A.permalink_url, lib: "warmup", link: PL, playing: A.permalink_url });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
      assert.deepStrictEqual(plBodies[plBodies.length - 1], [900, 902]);
      assert.strictEqual((await post("/api/sc/add", { url: A.permalink_url, lib: "warmup", link: PL, like: false, at: 1 })).status, 200);
      assert.deepStrictEqual(plIds, [900, 901, 902]);
    });
    await now("POST /api/sc/add with undo: the track keeps its file and is not new", async () => {
      // two files whose names match no track; only the "warmup" library, for with 901 in another one nothing is pruned
      const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "djhq-links-music-")));
      const file = path.join(dir, "some other name.wav"), other = path.join(dir, "not this one.wav");
      for (const [f, hz] of [[file, 440], [other, 550]])
        execFileSync(core.FFMPEG, ["-nostdin", "-v", "error", "-f", "lavfi", "-i", `sine=f=${hz}:d=2`, f]);
      const S = core.STATE, roots = S.collection.roots, libraries = S.libraries, lib = core.activeLib();
      const mark = lib.seen_mark, added = lib.playlist.tracks.find((t) => t.id === "901").added;
      const rowOf = (v) => v.tracks.find((r) => r.id === "901");
      try {
        S.collection.roots = [{ id: "r1", path: dir }];
        S.libraries = [lib];
        lib.seen_mark = 5000;
        lib.playlist.tracks.find((t) => t.id === "901").added = 1000;
        S.assigned["901"] = file; S.by_hand["901"] = 1; S.rejected["901"] = [other];
        const before = rowOf((await post("/api/rescan")).body);
        assert.deepStrictEqual([before.file, before.is_new, before.manual_match], [file, false, true], JSON.stringify(before));
        const remove = async () => {
          const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "warmup", link: PL });
          assert.strictEqual(r.status, 200, JSON.stringify(r.body));
          assert.strictEqual(typeof r.body.sc_result.undo, "number");
          assert.ok(!("901" in S.assigned), "the pin was not pruned, so this test proves nothing");
          return r.body.sc_result;
        };
        const add = async (at, undo) => {
          const r = await post("/api/sc/add", { url: A.permalink_url, lib: "warmup", link: PL, like: false, at, undo });
          assert.strictEqual(r.status, 200, JSON.stringify(r.body));
          return rowOf(r.body);
        };
        const gone = await remove();
        const after = await add(gone.at, gone.undo);
        assert.deepStrictEqual([after.file, after.added, after.is_new, after.manual_match, after.rejected_files, after.is_new_file],
          [file, 1000, false, true, before.rejected_files, before.is_new_file], JSON.stringify(after));
        // the same Undo again, as when its first answer never reached the page: the row stays as it was put back
        const replay = await add(gone.at, gone.undo);
        assert.deepStrictEqual([replay.file, replay.added, replay.is_new, replay.manual_match], [file, 1000, false, true], JSON.stringify(replay));
        // an id of no removal: a plain add
        const again = await remove();
        const plain = await add(again.at, 999999);
        assert.strictEqual(plain.is_new, true);
        assert.ok(!("901" in S.assigned));
        // the file pinned meanwhile to a track of another playlist stays with that one; the rest comes back
        S.assigned["901"] = file; S.by_hand["901"] = 1; S.rejected["901"] = [other];
        S.libraries = [lib, { id: "second", dir: "", url: "https://soundcloud.com/djyou/sets/second",
          playlist: { title: "Second", url: "", tracks: [core.trackFromApi(D, 0)] } }];
        const moved = await remove();
        await post("/api/library", { op: "select", id: "second" });
        assert.strictEqual((await post("/api/assign", { id: "903", file })).status, 200);
        await post("/api/library", { op: "select", id: "warmup" });
        const shared = await add(moved.at, moved.undo);
        assert.deepStrictEqual(Object.keys(S.assigned).filter((k) => S.assigned[k] === file), ["903"]);
        assert.ok(!("901" in S.assigned) && !("901" in S.by_hand));
        assert.deepStrictEqual([shared.manual_match, shared.rejected_files], [false, [other]], JSON.stringify(shared));
      } finally {
        S.collection.roots = roots; S.libraries = libraries; lib.seen_mark = mark;
        const t = lib.playlist.tracks.find((x) => x.id === "901");
        if (t) t.added = added;
        for (const m of ["assigned", "by_hand", "rejected", "match_ok", "overrides"]) for (const k of ["901", "903"]) delete S[m][k];
        delete S.history["t:903"];
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      }
    });
    await now("POST /api/sc/remove with playing: the player moving on while the request waits for the page writes nothing", async () => {
      const nowPlaying = (t) => view.playing(async () => ({ url: t.permalink_url, title: t.title, artist: "velourstatic", playing: true, at: 0, of: 0 }));
      for (const [id, link] of [["warmup", PL], ["likes", "https://soundcloud.com/djyou/likes"]]) {
        await post("/api/library", { op: "select", id });
        if (id === "likes") await putBack();
        nowPlaying(A);
        writes.length = 0;
        let waited = 0;
        onWriteWait = () => { waited++; nowPlaying(B); };
        try {
          const r = await post("/api/sc/remove", { url: A.permalink_url, lib: id, link, playing: A.permalink_url });
          assert.deepStrictEqual([r.status, r.body.code], [500, "track_changed"], id + " " + JSON.stringify(r.body));
          assert.strictEqual(waited, 1, id);
          assert.deepStrictEqual(writes, [], id);
          assert.ok(core.activeLib().playlist.tracks.some((t) => t.id === "901"), id);
        } finally { onWriteWait = null; view.playing(async () => null); }
      }
      await post("/api/library", { op: "select", id: "warmup" });
    });
    await now("POST /api/sc/remove with playing: a repaired bar link whose badge names another track writes nothing", async () => {
      const n = plBodies.length;
      // the same broken link stands for A, but the badge names another artist's track of that name
      view.playing(async () => ({ url: A.permalink_url, title: "first", artist: "someone else", playing: true, at: 0, of: 0, repaired: true }));
      const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "warmup", link: PL, playing: A.permalink_url });
      assert.deepStrictEqual([r.status, r.body.code], [500, "track_changed"], JSON.stringify(r.body));
      assert.strictEqual(plBodies.length, n);
      // a badge with no artist could be anyone's track of that name
      for (const artist of ["", "  "]) {
        view.playing(async () => ({ url: A.permalink_url, title: "first", artist, playing: true, at: 0, of: 0, repaired: true }));
        const bare = await post("/api/sc/remove", { url: A.permalink_url, lib: "warmup", link: PL, playing: A.permalink_url });
        assert.deepStrictEqual([bare.status, bare.body.code], [500, "track_changed"], JSON.stringify(artist) + " " + JSON.stringify(bare.body));
        assert.strictEqual(plBodies.length, n, "a PUT was sent");
      }
      // the badge names A: it goes
      view.playing(async () => ({ url: A.permalink_url, title: "first", artist: "velourstatic", playing: true, at: 0, of: 0, repaired: true }));
      const ok = await post("/api/sc/remove", { url: A.permalink_url, lib: "warmup", link: PL, playing: A.permalink_url });
      assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
      assert.strictEqual(plBodies.length, n + 1);
      assert.strictEqual((await post("/api/sc/add", { url: A.permalink_url, lib: "warmup", link: PL, like: false, at: 1 })).status, 200);
      view.playing(async () => null);
    });
    await now("POST /api/sc/add with at: a track already back on SoundCloud keeps its place there, unchanged", async () => {
      const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "warmup", link: PL });
      assert.strictEqual(r.body.sc_result.at, 1);
      plIds = [900, 902, 901];   // put back at the end on SoundCloud's site meanwhile
      const n = plBodies.length;
      const a = await post("/api/sc/add", { url: A.permalink_url, lib: "warmup", link: PL, like: false, at: 1 });
      assert.strictEqual(a.status, 200, JSON.stringify(a.body));
      assert.strictEqual(plBodies.length, n, "a PUT was sent");
      assert.strictEqual(a.body.sc_result.unchanged, true);
      assert.deepStrictEqual(core.activeLib().playlist.tracks.map((t) => t.id), ["900", "902", "901"]);
      plIds = [900, 901, 902];   // as the next checks expect
      const lib = core.activeLib(); lib.playlist.tracks = [C, A, B].map((t) => core.trackFromApi(t, 0));
    });
    await now("POST /api/sc/add with at: the row goes next to its neighbours on SoundCloud, not at the same index", async () => {
      const lib = core.activeLib(), rows = (list) => list.map((t) => core.trackFromApi(t, 0));
      const ids = () => lib.playlist.tracks.map((t) => t.id);
      const undo = async () => {
        const r = await post("/api/sc/remove", { url: A.permalink_url, lib: "warmup", link: PL });
        assert.strictEqual(r.status, 200, JSON.stringify(r.body));
        const a = await post("/api/sc/add", { url: A.permalink_url, lib: "warmup", link: PL, like: false, at: r.body.sc_result.at });
        assert.strictEqual(a.status, 200, JSON.stringify(a.body));
      };
      try {
        // 950 is on SoundCloud only: DJ HQ's list lacks it
        plIds = [900, 950, 901, 902]; lib.playlist.tracks = rows([C, A, B]);
        await undo();
        assert.deepStrictEqual(ids(), ["900", "901", "902"]);
        assert.deepStrictEqual(plIds, [900, 950, 901, 902]);
        // neither neighbour before it is local: it goes before the one after it
        plIds = [950, 901, 902]; lib.playlist.tracks = rows([A, B]);
        await undo();
        assert.deepStrictEqual(ids(), ["901", "902"]);
      } finally { plIds = [900, 901, 902]; lib.playlist.tracks = rows([C, A, B]); }
    });
    await now("POST /api/sc/add with like: a track already in the playlist but newly liked is no unchanged", async () => {
      writes.length = 0;
      const r = await post("/api/sc/add", { url: A.permalink_url, lib: "warmup", link: PL, like: true });
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.deepStrictEqual(writes, ["PUT /users/7/track_likes/901"]);
      assert.deepStrictEqual([r.body.sc_result.liked, r.body.sc_result.unchanged], [true, undefined]);
      const n = await post("/api/sc/add", { url: A.permalink_url, lib: "warmup", link: PL, like: false });
      assert.strictEqual(n.body.sc_result.unchanged, true);
    });
    await now("POST /api/sc/status: a repaired bar link resolves to a track only when the badge's title and artist match it", async () => {
      const status = async () => (await post("/api/sc/status")).body;
      view.playing(async () => ({ url: A.permalink_url, title: "second", artist: "velourstatic", playing: true, at: 0, of: 0, repaired: true }));
      const s = await status();
      assert.strictEqual(s.now.track, null, JSON.stringify(s.now));
      assert.strictEqual(s.now.in_playlist, false);
      view.playing(async () => ({ url: A.permalink_url, title: "first", artist: "velourstatic", playing: true, at: 0, of: 0, repaired: true }));
      const s2 = await status();
      assert.strictEqual(s2.now.track && s2.now.track.id, "901", JSON.stringify(s2.now));
      assert.strictEqual(s2.now.in_playlist, true);
    });
  } finally { global.fetch = realFetch; view.playing(async () => null); }
}

/** The player's part of POST /api/sc/status goes its own way: it reaches the page while the session can't be read,
 *  is slow or never answers, and a track lookup that fails or is slow is not kept as "no track". SoundCloud's
 *  `resolve` is answered here, no request leaves the computer. */
async function playerChecks({ port, status, signedInPage, view }) {
  const NAMES = ["one", "two", "three", "four", "five"];
  const link = (name) => "https://soundcloud.com/velourstatic/bar-" + name;
  const playing = (name) => async () => ({ url: link(name), title: name, artist: "velourstatic", playing: true, at: 3, of: 100 });
  const asked = {}, failOnce = new Set(), slow = new Map(), realFetch = global.fetch;
  global.fetch = async (u, init) => {
    const url = new URL(String(u));
    if (url.hostname === "127.0.0.1") return realFetch(u, init);
    if (url.pathname !== "/resolve") throw new Error("unexpected request in a test: " + url.pathname);
    const name = url.searchParams.get("url").split("/bar-")[1];
    asked[name] = (asked[name] || 0) + 1;
    if (failOnce.delete(name)) throw new Error("socket hang up");
    if (slow.has(name)) await sleep(slow.get(name));
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 600 + NAMES.indexOf(name), kind: "track", title: name,
      permalink_url: link(name), duration: 100000, user: { username: "velourstatic" } }) };
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const within = (p, ms) => { let timer; return Promise.race([p, new Promise((r) => { timer = setTimeout(() => r("late"), ms); })]).finally(() => clearTimeout(timer)); };
  /** a `me` that answers only when let go */
  const hung = () => { let go; const p = new Promise((r) => { go = r; }); return { answer: () => p, release: () => go({ status: 200, body: JSON.stringify(ME) }) }; };
  const page = (init) => {
    const P = signedInPage();
    P.run(`dcTicker = () => {}; ${init || ""}`);   // the ticker's interval would never end here
    P.now = () => JSON.parse(P.run(`JSON.stringify({ url: SC.now && SC.now.url, playing: SC.now && SC.now.playing, at: SC.now && SC.now.at,
      who: scWho(), signedIn: SC.signed_in, captcha: SC.captcha })`));
    return P;
  };
  try {
    await now("the Discover bar follows the player while the session's user can't be read; the account stays, the bot check shows", async () => {
      view.setToken("made-up-session-token-bar-a");
      view.answer(async () => ({ status: 0, body: "net::ERR_NETWORK_CHANGED" }));
      view.playing(playing("one"));
      const P = page();
      await P.run(`dcPoll()`);
      assert.deepStrictEqual(P.now(), { url: link("one"), playing: true, at: 3, who: "7", signedIn: true, captcha: false });
      view.playing(playing("two"));
      view.botCheck(true);
      try { await P.run(`dcPoll()`); } finally { view.botCheck(false); }
      assert.deepStrictEqual(P.now(), { url: link("two"), playing: true, at: 3, who: "7", signedIn: true, captcha: true });
    });
    await now("POST /api/sc/status: a session that never answers is sc_slow within 5 s, with the player; {wait: true} waits for it", async () => {
      view.setToken("made-up-session-token-bar-b");
      const me = hung();
      view.answer(me.answer);
      view.playing(playing("three"));
      // the page's start (no status taken yet, Discover closed) waits for the account instead
      const start = page(`SC = { available: false, signed_in: false, me: null, can: null, now: null, url: '', captcha: false };`);
      let poll, asking, waiting;
      try {
        poll = start.run(`dcPoll()`);
        waiting = status({ wait: true });
        asking = status();
        const s = await within(asking, 5000);
        assert.notStrictEqual(s, "late", "no answer within 5 s");
        assert.deepStrictEqual([s.available, s.session, s.session_error, s.signed_in, s.me, s.can, s.now && s.now.url],
          [true, "unavailable", "sc_slow", null, null, null, link("three")], JSON.stringify(s));
        assert.strictEqual(await within(waiting, 100), "late", "{wait: true} did not wait for the session");
      } finally { me.release(); await Promise.allSettled([poll, waiting, asking]); }
      const w = await waiting;
      assert.deepStrictEqual([w.session, w.me && w.me.id], ["in", 7], JSON.stringify(w));
      assert.strictEqual(start.run(`scWho()`), "7", "the page's start did not learn the account");
      const s2 = await status();
      assert.deepStrictEqual([s2.session, s2.me && s2.me.id], ["in", 7], JSON.stringify(s2));
    });
    await now("POST /api/sc/status: a track lookup that fails or is slow gives no track for that poll only", async () => {
      view.setToken("made-up-session-token-bar-c");
      view.answer(meAnswer(200, ME));
      failOnce.add("four");
      view.playing(playing("four"));
      assert.strictEqual((await status()).now.track, null);
      assert.strictEqual((await status()).now.track, null);
      assert.strictEqual(asked.four, 1, "a failed lookup was tried again at once");
      await sleep(3100);
      const s = await status();
      assert.strictEqual(s.now.track && s.now.track.id, "603", JSON.stringify(s.now));
      // a slow one: the answer does not wait for it, and the next poll has the track without asking again
      slow.set("five", 1600);
      view.playing(playing("five"));
      const s1 = await status();
      assert.deepStrictEqual([s1.now.url, s1.now.track], [link("five"), null], JSON.stringify(s1.now));
      const s2 = await status();
      assert.strictEqual(s2.now.track && s2.now.track.id, "604", JSON.stringify(s2.now));
      assert.strictEqual(asked.five, 1);
    });
    await now("POST /api/sc/status: a session read begun before Sign out gives no later poll an account", async () => {
      view.setToken("made-up-session-token-bar-d");
      view.playing(async () => null);
      const me = hung();
      view.answer(me.answer);
      let signedOut;
      view.holdSignOut(new Promise((r) => { signedOut = r; }));
      let before, during, out, later;
      try {
        before = status({ wait: true });
        await sleep(100);
        out = fetch(`http://127.0.0.1:${port}/api/sc/signout`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        await sleep(100);
        during = status({ wait: true });   // the session is still there while the sign-out runs
        await sleep(100);
        signedOut();
        assert.strictEqual((await out).status, 200);
        later = status({ wait: true });
        const s = await within(later, 5000);
        assert.notStrictEqual(s, "late", "the poll after Sign out waits for a read begun before it");
        assert.deepStrictEqual([s.session, s.signed_in, s.me], ["out", false, null], JSON.stringify(s));
      } finally { signedOut(); view.holdSignOut(null); me.release(); await Promise.allSettled([before, during, out, later]); }
    });
  } finally { global.fetch = realFetch; view.playing(async () => null); view.answer(meAnswer(200, ME)); }
}

async function accountAcrossServer() {
  const { startServer } = require("../dist/server");
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-links-sc-"));
  // the view's token is the real provider (src/sctoken.ts) over a stand-in cookie store and a fake clock;
  // its Sign out clears that stand-in store, as the real one clears the session partition
  let me = meAnswer(200, ME), signedOut = 0, playing = async () => null;
  let botCheck = false, signOutGate = null;   // the bot check is up in the view; set: the sign-out ends only once it resolves
  const J = jar({ oauth_token: ["made-up-session-token"] }), undoKey = [];
  let provider = scTokens(J.deps);
  const setToken = (t) => { J.cookies = { ...J.cookies, oauth_token: [t] }; };
  const view = {
    show: async () => {}, hide() {}, setBounds() {}, setKeys() {}, setUndoKey: (until) => undoKey.push(until), navigate() {}, back() {}, player: async () => ({ ok: false }),
    nowPlaying: () => playing(), starting: () => null, captcha: async () => botCheck, url: () => "https://soundcloud.com/discover",
    token: () => provider.token(), signOut: async () => { signedOut++; await signOutGate; J.cookies = {}; },
    api: (...a) => me(...a),
  };
  const server = await startServer({ dataDir: data, port: 0, sc: view });
  ownDownloads(data);
  core.STATE.client_id = "made-up-client";   // nothing is scraped: the transport answers every request
  const port = server.address().port;
  const status = async (body = {}) => (await fetch(`http://127.0.0.1:${port}/api/sc/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  try {
    await now("POST /api/sc/status: a session whose user could not be read is unavailable (signed_in null), not signed out", async () => {
      const ok = await status();
      assert.strictEqual(ok.session, "in"); assert.strictEqual(ok.signed_in, true); assert.strictEqual(ok.me.id, 7);
      // another session token (not cached yet), and the read of its user fails on the network
      setToken("made-up-session-token-2");
      me = async () => ({ status: 0, body: "net::ERR_NETWORK_CHANGED" });
      const s = await status();
      assert.deepStrictEqual([s.available, s.session, s.signed_in, s.me, s.session_error], [true, "unavailable", null, null, "sc_page_failed"], JSON.stringify(s));
    });
    await now("the Discover page: Check account status on an unavailable session leaves it unknown, with no Signed out", async () => {
      const P = discoverPage(port);
      const said = P.run(`t('discover.toast.signedOut')`);
      setToken("made-up-session-token-page");   // a session whose user is not cached, and `me` fails on the network
      me = async () => ({ status: 0, body: "net::ERR_NETWORK_CHANGED" });
      // signed in as DJ You; a sign-out answered nothing clear, so the page looks at the session
      P.run(`SC = { available: true, signed_in: true, me: { id: 7, username: 'DJ You' }, can: null, now: null, url: '', captcha: false };`);
      await P.run(`scCheckSession()`);
      const r = P.run(`JSON.stringify({ out: SC_OUT, who: scWho(), signedIn: SC.signed_in, gen: DC.outGen || 0 })`);
      assert.deepStrictEqual(JSON.parse(r), { out: "unconfirmed", who: "7", signedIn: true, gen: 0 }, r);
      assert.ok(!P.toasts.includes(said), "the page said it signed out: " + JSON.stringify(P.toasts));
      // SoundCloud now refuses the token (401): that is a sign-out, and the page says so
      setToken("made-up-session-token-3");
      me = meAnswer(401, "");
      await P.run(`scCheckSession()`);
      const r2 = P.run(`JSON.stringify({ out: SC_OUT, who: scWho(), signedIn: SC.signed_in })`);
      assert.deepStrictEqual(JSON.parse(r2), { out: null, who: "", signedIn: false }, r2);
      assert.ok(P.toasts.includes(said), "no Signed out after a refused token: " + JSON.stringify(P.toasts));
    });
    // the two cases of the review, through the real provider, the route and the page: a cookie store that cannot
    // be read, and a refresh cookie with no access token within the limit. Neither is a sign-out.
    const signedInPage = () => {
      const P = discoverPage(port);
      P.said = P.run(`t('discover.toast.signedOut')`);
      P.run(`SC = { available: true, signed_in: true, me: { id: 7, username: 'DJ You' }, can: null, now: null, url: '', captcha: false };`);
      P.state = () => JSON.parse(P.run(`JSON.stringify({ out: SC_OUT, who: scWho(), signedIn: SC.signed_in })`));
      return P;
    };
    await now("provider to page: a cookie store that cannot be read leaves the session unknown, no Signed out", async () => {
      J.cookies = { oauth_token: ["made-up-session-token-4"], oauth_refresh_token: ["made-up-refresh"] };
      const before = JSON.stringify(J.cookies);
      provider = scTokens(J.deps);
      me = meAnswer(200, ME);
      J.fail = new Error("cookie store is locked");
      try {
        // the page first (what the DJ sees), then the route's own answer
        const P = signedInPage();
        await P.run(`scCheckSession()`);
        assert.ok(!P.toasts.includes(P.said), "the page said it signed out: " + JSON.stringify(P.toasts));
        assert.deepStrictEqual(P.state(), { out: "unconfirmed", who: "7", signedIn: true });
        const s = await status();
        assert.deepStrictEqual([s.available, s.session, s.signed_in, s.me, s.session_error], [true, "unavailable", null, null, "sc_cookies_unreadable"], JSON.stringify(s));
      } finally { J.fail = null; }
      assert.strictEqual(JSON.stringify(J.cookies), before, "the cookies were changed");
    });
    await now("provider to page: a refresh cookie with no access token within the limit leaves the session unknown, no Signed out", async () => {
      J.cookies = { oauth_refresh_token: ["made-up-refresh"] };
      provider = scTokens(J.deps);
      const t0 = J.clock, renews = J.renews;
      const P = signedInPage();
      await P.run(`scCheckSession()`);
      assert.ok(J.clock - t0 >= 20000 && J.renews === renews + 1, "the provider did not wait for the renewal");
      assert.ok(!P.toasts.includes(P.said), "the page said it signed out: " + JSON.stringify(P.toasts));
      assert.deepStrictEqual(P.state(), { out: "unconfirmed", who: "7", signedIn: true });
      // the route within the minute after: no second wait, the same answer
      const s = await status();
      assert.deepStrictEqual([s.available, s.session, s.signed_in, s.me, s.session_error], [true, "unavailable", null, null, "sc_renew_timeout"], JSON.stringify(s));
      assert.strictEqual(J.renews, renews + 1);
      assert.deepStrictEqual(J.cookies, { oauth_refresh_token: ["made-up-refresh"] }, "the cookies were changed");
      // the connection is back and the page renewed the session: Check account status finds it still signed in
      J.cookies = { ...J.cookies, oauth_token: ["made-up-session-token-5"] };
      await P.run(`scCheckSession()`);
      assert.deepStrictEqual(P.state(), { out: "still", who: "7", signedIn: true });
      assert.ok(!P.toasts.includes(P.said));
    });
    await now("provider to page: no session cookies at all is a confirmed sign-out", async () => {
      J.cookies = {};
      provider = scTokens(J.deps);
      const s = await status();
      assert.deepStrictEqual([s.session, s.signed_in, s.me], ["out", false, null], JSON.stringify(s));
      const P = signedInPage();
      await P.run(`scCheckSession()`);
      assert.deepStrictEqual(P.state(), { out: null, who: "", signedIn: false });
      assert.ok(P.toasts.includes(P.said), "no Signed out with no session: " + JSON.stringify(P.toasts));
    });
    await now("the stand-in view was never signed out by the checks", async () => assert.strictEqual(signedOut, 0));
    await now("provider to page: a successful Sign out is confirmed, and the status after it says signed out", async () => {
      J.cookies = { oauth_token: ["made-up-session-token-6"], oauth_refresh_token: ["made-up-refresh"] };
      provider = scTokens(J.deps);
      me = meAnswer(200, ME);
      const P = signedInPage();
      await P.run(`scSignOut(true)`);
      assert.strictEqual(signedOut, 1);
      assert.deepStrictEqual(P.state(), { out: null, who: "", signedIn: false });
      assert.ok(P.toasts.includes(P.said), "no Signed out after Sign out: " + JSON.stringify(P.toasts));
      const s = await status();
      assert.deepStrictEqual([s.session, s.signed_in], ["out", false], JSON.stringify(s));
    });
    await now("POST /api/sc/undokey: until when the SoundCloud page takes the undo key, 0 for anything that is no time", async () => {
      for (const body of [{ until: 1700000000000 }, { until: 0 }, {}, { until: "x" }])
        assert.strictEqual((await fetch(`http://127.0.0.1:${port}/api/sc/undokey`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).status, 200);
      assert.deepStrictEqual(undoKey, [1700000000000, 0, 0, 0]);
    });
    await playerChecks({ port, status, signedInPage, view: {
      setToken: (t) => { J.cookies = { oauth_token: [t] }; provider = scTokens(J.deps); }, answer: (a) => { me = a; }, playing: (f) => { playing = f; },
      botCheck: (on) => { botCheck = on; }, holdSignOut: (p) => { signOutGate = p; } } });
    await removalChecks({ port, view: { setToken: (t) => { J.cookies = { oauth_token: [t] }; provider = scTokens(J.deps); }, answer: (a) => { me = a; }, playing: (f) => { playing = f; } } });
  } finally {
    server.close();
    core.setScTransport(null);
    core.shutdown();
    try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 3 }); } catch { console.log("(temp folder left: " + data + ")"); }
  }
}

(async () => {
  for (const run of pending) await run();
  // the database stays open (and locked) until shutdown: Windows can't delete it before
  core.shutdown();
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
  catch { console.log("(temp folder left: " + tmp + ")"); }
  await accountAcrossServer();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
