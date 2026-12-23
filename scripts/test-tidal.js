/* Offline checks of the TIDAL login (src/tidalauth.ts) and of the TIDAL source (src/sources/tidal.ts): the
 * login's PKCE and `state` checks, token refresh and what ends a login, and (below) the reading of a playlist,
 * its completeness proof and the refresh that keeps the file queue free. Everything TIDAL sends is invented (here
 * and in scripts/fixtures/tidal/*.json); the requests go to stand-ins, the global fetch throws, so nothing here
 * can reach the network, and nothing plays sound.
 *
 *   npm run test:tidal
 *
 * Temp folders and made-up tokens only. */
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

let netCalls = 0;
globalThis.fetch = async () => { netCalls++; throw new Error("the network must not be touched"); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "djhq-tidal-"));
process.env.DJHQ_RB_DB = path.join(tmp, "no-rekordbox", "master.db");
const core = require("../dist/core");
const sources = require("../dist/sources");
const { tidalAuth, tidalRedirect } = require("../dist/tidalauth");
core.init(tmp, false);

let failed = 0, passed = 0;
const pending = [];
const test = (name, fn) => pending.push(async () => {
  try { await fn(); passed++; console.log("ok   " + name); }
  catch (e) { failed++; console.log("FAIL " + name + "\n     " + (e && e.stack || e)); }
});
const code = async (p) => { try { await p; } catch (e) { return e.code || e.body?.error || e.message; } return null; };
const b64url = (b) => Buffer.from(b).toString("base64url");

// ---------------- stand-ins for the login ----------------

const SECRETS = ["acc-secret-1", "ref-secret-1", "acc-secret-2", "ref-secret-2", "code-secret-1"];
const json = (status, body, headers = {}) => ({ status, headers: { get: (k) => headers[String(k).toLowerCase()] ?? null }, text: async () => typeof body === "string" ? body : JSON.stringify(body) });
const never = () => new Promise(() => {});

/** an auth with a stand-in clock (ms), store, window and TIDAL: `tidal(url, init)` answers requests; `log` holds them */
function rig(over = {}) {
  const r = {
    clock: 1_000_000, log: [], saved: [], cleared: 0, closed: 0, opened: [],
    stored: over.stored ?? null,
    persistent: over.persistent ?? true,
    tidal: over.tidal || (async () => json(500, {})),
    window: over.window || (async () => null),
  };
  r.store = {
    load: () => r.stored,
    save: (l) => { r.saved.push(JSON.parse(JSON.stringify(l))); if (r.persistent) r.stored = JSON.parse(JSON.stringify(l)); return r.persistent; },
    clear: () => { r.cleared++; r.stored = null; },
  };
  r.auth = tidalAuth({
    fetch: async (url, init) => { const rec = { url, init, params: init?.body ? Object.fromEntries(new URLSearchParams(init.body)) : null }; r.log.push(rec); return r.tidal(url, init, rec); },
    now: () => r.clock,
    sleep: over.sleep || (() => never()),
    store: r.store,
    openLogin: async (url) => { r.opened.push(url); return r.window(url, r); },
    closeLogin: () => { r.closed++; },
  });
  r.tokenCalls = () => r.log.filter((x) => x.url.includes("/oauth2/token"));
  return r;
}
const goodLogin = (over = {}) => ({ access: "acc-secret-1", refresh: "ref-secret-1", exp: 1_000_000 + 86_400_000, scope: "playlists.read collection.read user.read", user: { id: "u-1", name: "Kora", country: "DE" }, ...over });
const tokenAnswer = (over = {}) => json(200, { access_token: "acc-secret-2", token_type: "Bearer", expires_in: 86400, refresh_token: "ref-secret-2", scope: "playlists.read collection.read user.read", ...over });
const meAnswer = (over = {}) => json(200, { data: { id: "u-1", type: "users", attributes: { username: "Kora", country: "de", email: "kora@invented.test", ...over } } });
/** TIDAL for a good login: the window is given the redirect with the code and the state of the authorize URL */
function goodTidal(extra = {}) {
  return async (url, init, rec) => {
    if (url.includes("/oauth2/token")) return extra.token ? extra.token(rec) : tokenAnswer();
    if (url.endsWith("/users/me")) return extra.me ? extra.me() : meAnswer();
    return json(404, {});
  };
}
const stateOf = (u) => new URL(u).searchParams.get("state");
const backWith = (u, q) => `http://127.0.0.1/?${q.replace("{state}", encodeURIComponent(stateOf(u)))}`;
const goodWindow = async (u) => backWith(u, "code=code-secret-1&state={state}");

/** nothing secret in an error, a status or a stored line */
function clean(thing, label) {
  const text = typeof thing === "string" ? thing : JSON.stringify(thing, Object.getOwnPropertyNames(Object(thing)).concat(["code", "vars", "message"]));
  for (const s of SECRETS) assert.ok(!String(text).includes(s), `${label}: ${s} leaked`);
}
async function failure(p) { try { await p; } catch (e) { return e; } throw new Error("did not throw"); }

// ---------------- the redirect ----------------

test("only http://127.0.0.1/ is the redirect, every other address on this computer is blocked, the rest passes", () => {
  for (const u of ["http://127.0.0.1", "http://127.0.0.1/", "http://127.0.0.1/?code=x&state=y", "http://127.0.0.1/?error=access_denied", "http://127.0.0.1:80/?code=x", "http://2130706433/?code=x"])
    assert.strictEqual(tidalRedirect(u), "take", u);
  for (const u of ["http://127.0.0.1:8080/", "http://127.0.0.1/cb", "http://127.0.0.1/cb/?code=x", "https://127.0.0.1/", "http://user@127.0.0.1/", "http://user:pw@127.0.0.1/",
    "http://127.0.0.2/", "http://127.1.2.3/x", "http://localhost/", "http://localhost:3000/?code=x", "https://localhost/", "http://foo.localhost/", "http://[::1]/", "http://[::1]:9/",
    "http://[::ffff:127.0.0.1]/", "http://0.0.0.0/", "ws://127.0.0.1/", "ftp://127.0.0.1/"])
    assert.strictEqual(tidalRedirect(u), "block", u);
  for (const u of ["https://tidal.com/", "https://login.tidal.com/authorize", "http://127.0.0.1.evil.test/", "http://evil.test/?u=http://127.0.0.1/", "https://www.google.com/",
    "http://10.0.0.1/", "http://192.168.1.1/", "about:blank", "not a url", "", "data:text/html,x"])
    assert.strictEqual(tidalRedirect(u), "pass", u);
});

// ---------------- connect ----------------

test("a login asks TIDAL for exactly the agreed scopes with PKCE S256, then trades the code, and counts only after the account came", async () => {
  const r = rig({ tidal: goodTidal(), window: goodWindow });
  const e0 = r.auth.epoch();
  const st = await r.auth.connect();
  assert.deepStrictEqual(st, { state: "connected", name: "Kora", kept: true });
  assert.ok(r.auth.epoch() > e0, "the epoch grew");
  const u = new URL(r.opened[0]);
  assert.strictEqual(u.origin + u.pathname, "https://login.tidal.com/authorize");
  const q = Object.fromEntries(u.searchParams);
  assert.deepStrictEqual(Object.keys(q).sort(), ["client_id", "code_challenge", "code_challenge_method", "redirect_uri", "response_type", "scope", "state"]);
  assert.deepStrictEqual([q.response_type, q.client_id, q.redirect_uri, q.scope, q.code_challenge_method], ["code", "64M0DIuhRw7SzSeu", "http://127.0.0.1", "playlists.read collection.read user.read", "S256"]);
  assert.ok(r.opened[0].includes("redirect_uri=http%3A%2F%2F127.0.0.1&"), "the redirect goes out exactly, not even a slash more");
  assert.ok(q.state.length >= 43 && /^[A-Za-z0-9_-]+$/.test(q.state), "32 random bytes, base64url");
  const [tok, me] = r.log;
  assert.strictEqual(tok.url, "https://auth.tidal.com/v1/oauth2/token");
  assert.strictEqual(tok.init.method, "POST");
  assert.deepStrictEqual([tok.params.grant_type, tok.params.client_id, tok.params.code, tok.params.redirect_uri], ["authorization_code", "64M0DIuhRw7SzSeu", "code-secret-1", "http://127.0.0.1"]);
  assert.strictEqual(b64url(crypto.createHash("sha256").update(tok.params.code_verifier).digest()), q.code_challenge, "the verifier is the one the challenge was made of");
  assert.ok(tok.params.code_verifier.length >= 43, "32 random bytes");
  assert.strictEqual(me.url, "https://openapi.tidal.com/v2/users/me");
  assert.strictEqual(me.init.headers.authorization, "Bearer acc-secret-2");
  assert.deepStrictEqual(r.auth.account(), { id: "u-1", name: "Kora", country: "DE" });
  assert.strictEqual(r.saved.length, 1);
  assert.deepStrictEqual(r.saved[0].user, { id: "u-1", name: "Kora", country: "DE" });
  assert.ok(!JSON.stringify(r.saved[0].user).includes("kora@"), "the email is not kept");
  assert.ok(r.closed >= 1, "the window is closed");
  clean(r.auth.status(), "status");
  // a second login makes a fresh verifier and state
  await r.auth.connect();
  assert.notStrictEqual(stateOf(r.opened[0]), stateOf(r.opened[1]));
  assert.notStrictEqual(r.log[0].params.code_verifier, r.tokenCalls()[1].params.code_verifier);
});

test("a wrong, missing or doubled state, a foreign page or no code make no token request", async () => {
  for (const [label, back, want] of [
    ["wrong", (u) => backWith(u, "code=code-secret-1&state=other"), "td_login_mismatch"],
    ["missing", () => "http://127.0.0.1/?code=code-secret-1", "td_login_mismatch"],
    ["empty", () => "http://127.0.0.1/?code=code-secret-1&state=", "td_login_mismatch"],
    ["doubled same", (u) => backWith(u, "code=code-secret-1&state={state}&state={state}"), "td_login_mismatch"],
    ["doubled other", (u) => backWith(u, "code=code-secret-1&state={state}&state=other"), "td_login_mismatch"],
    ["error with a wrong state", (u) => backWith(u, "error=server_error&state=other"), "td_login_mismatch"],
    ["no query", () => "http://127.0.0.1/", "td_login_mismatch"],
    ["not a url", () => "garbage", "td_login_mismatch"],
    ["no code", (u) => backWith(u, "state={state}"), "td_login_failed"],
    ["doubled code", (u) => backWith(u, "code=a&code=b&state={state}"), "td_login_failed"],
    ["another error", (u) => backWith(u, "error=server_error&state={state}"), "td_login_failed"],
    ["an error text that is none", (u) => backWith(u, "error=Boom%20Boom%20123&state={state}"), "td_login_failed"],
  ]) {
    const r = rig({ tidal: goodTidal(), window: async (u) => back(u) });
    const e = await failure(r.auth.connect());
    assert.strictEqual(e.code, want, label);
    assert.strictEqual(r.log.length, 0, label + ": nothing asked of TIDAL");
    assert.strictEqual(r.saved.length, 0, label);
    assert.strictEqual(r.auth.status().state, "none", label);
    if (e.vars) assert.ok(/^[a-z_]{1,40}$/.test(e.vars.error), label + ": " + e.vars.error);
    clean(e, label);
  }
});

test("a closed window and access_denied end quietly; a second call joins the first", async () => {
  let r = rig({ window: async () => null });
  assert.deepStrictEqual(await r.auth.connect(), { state: "none", kept: true });
  r = rig({ window: async (u) => backWith(u, "error=access_denied&state={state}") });
  assert.deepStrictEqual(await r.auth.connect(), { state: "none", kept: true });
  assert.strictEqual(r.log.length, 0);
  // joined
  let open; const wait = new Promise((res) => { open = res; });
  r = rig({ tidal: goodTidal(), window: async (u) => { await wait; return goodWindow(u); } });
  const a = r.auth.connect(), b = r.auth.connect();
  assert.strictEqual(r.auth.status().state, "connecting");
  open();
  assert.deepStrictEqual(await a, await b);
  assert.strictEqual(r.opened.length, 1, "one window");
  assert.strictEqual(r.tokenCalls().length, 1);
  // cancel: the window is closed, the attempt ends
  let end; const w2 = new Promise((res) => { end = res; });
  r = rig({ window: async () => w2 });
  const c = r.auth.connect();
  r.auth.cancel();
  assert.ok(r.closed >= 1);
  end(null);
  assert.strictEqual((await c).state, "none");
});

test("a login that lacks a scope, or has no account, is no login", async () => {
  for (const [label, tidal, want, err] of [
    ["a scope missing", goodTidal({ token: () => tokenAnswer({ scope: "playlists.read user.read" }) }), "td_login_failed", "scope"],
    ["no account answer", goodTidal({ me: () => json(401, {}) }), "td_login_failed", "account"],
    ["an id that is no id", goodTidal({ me: () => json(200, { data: { id: "a b/c", attributes: {} } }) }), "td_login_failed", "account"],
    ["the token refused", goodTidal({ token: () => json(400, { error: "invalid_grant", error_description: "code-secret-1 is bad" }) }), "td_login_failed", "invalid_grant"],
    ["a body that is none", goodTidal({ token: () => json(200, "<html>acc-secret-2</html>") }), "td_login_failed", "no_token"],
    ["a server error", goodTidal({ token: () => json(503, "down") }), "td_login_failed", "server"],
    ["busy", goodTidal({ token: () => json(429, {}) }), "td_busy", undefined],
  ]) {
    const r = rig({ tidal, window: goodWindow });
    const e = await failure(r.auth.connect());
    assert.strictEqual(e.code, want, label);
    if (err) assert.strictEqual(e.vars.error, err, label);
    assert.strictEqual(r.saved.length, 0, label + ": nothing saved");
    assert.strictEqual(r.auth.account(), null, label);
    clean(e, label);
  }
  // the scope may come as a list, and may be left out (only a scope that is there is checked)
  let r = rig({ tidal: goodTidal({ token: () => tokenAnswer({ scope: ["playlists.read", "collection.read", "user.read", "extra"] }) }), window: goodWindow });
  assert.strictEqual((await r.auth.connect()).state, "connected");
  r = rig({ tidal: goodTidal({ token: () => tokenAnswer({ scope: undefined }) }), window: goodWindow });
  assert.strictEqual((await r.auth.connect()).state, "connected");
  // no name: left out
  r = rig({ tidal: goodTidal({ me: () => meAnswer({ username: undefined }) }), window: goodWindow });
  assert.deepStrictEqual(await r.auth.connect(), { state: "connected", kept: true });
});

test("a network error or a timeout while connecting is td_offline and keeps whatever login there was", async () => {
  const r = rig({ stored: goodLogin(), tidal: async () => { throw new Error("ECONNRESET to https://auth.tidal.com/?code=code-secret-1"); }, window: goodWindow });
  const e = await failure(r.auth.connect());
  assert.strictEqual(e.code, "td_offline");
  assert.deepStrictEqual(e.vars, { error: "network" });
  clean(e, "offline");
  assert.strictEqual(r.auth.status().state, "connected", "the earlier login stays");
  assert.strictEqual(r.cleared, 0);
});

test("a disconnect while the window is open ends the attempt and nothing is saved", async () => {
  let end; const w = new Promise((res) => { end = res; });
  const r = rig({ tidal: goodTidal(), window: async (u) => { const back = await w; return back === null ? null : goodWindow(u); } });
  const c = r.auth.connect();
  const e0 = r.auth.epoch();
  r.auth.disconnect();
  assert.ok(r.auth.epoch() > e0);
  end("late");   // the page answers after all
  const st = await c;
  assert.strictEqual(st.state, "none");
  assert.strictEqual(r.saved.length, 0);
  assert.strictEqual(r.log.length, 0, "the late answer is not traded for a token");
});

test("a login that is replaced while its token is being traded is dropped", async () => {
  let release; const hold = new Promise((res) => { release = res; });
  const r = rig({ window: goodWindow, tidal: async (url) => { if (url.includes("/oauth2/token")) { await hold; return tokenAnswer(); } return meAnswer(); } });
  const c = r.auth.connect();
  await new Promise((res) => setTimeout(res, 10));
  r.auth.disconnect();
  release();
  assert.strictEqual((await c).state, "none");
  assert.strictEqual(r.saved.length, 0);
  assert.strictEqual(r.auth.account(), null);
});

// ---------------- the token ----------------

test("a token that is good is handed out with no request; no login is td_sign_in", async () => {
  let r = rig({ stored: goodLogin() });
  assert.strictEqual(await r.auth.token(), "acc-secret-1");
  assert.strictEqual(r.log.length, 0);
  assert.deepStrictEqual(r.auth.status(), { state: "connected", name: "Kora", kept: true });
  r = rig();
  assert.strictEqual(await code(r.auth.token()), "td_sign_in");
  assert.deepStrictEqual(r.auth.status(), { state: "none", kept: true });
  assert.strictEqual(r.log.length, 0);
});

test("a token is refreshed 60 s before it ends, the new refresh token is saved before the token is handed out, the old one stays when none comes", async () => {
  const r = rig({ stored: goodLogin({ exp: 1_000_000 + 59_000 }), tidal: async (u, i, rec) => tokenAnswer({ refresh_token: undefined }) });
  const t = await r.auth.token();
  assert.strictEqual(t, "acc-secret-2");
  const rec = r.tokenCalls()[0];
  assert.deepStrictEqual(rec.params, { grant_type: "refresh_token", client_id: "64M0DIuhRw7SzSeu", refresh_token: "ref-secret-1", scope: "playlists.read collection.read user.read" });
  assert.strictEqual(r.saved.length, 1);
  assert.strictEqual(r.saved[0].access, "acc-secret-2");
  assert.strictEqual(r.saved[0].refresh, "ref-secret-1", "the old refresh token stays");
  assert.strictEqual(r.saved[0].exp, 1_000_000 + 86_400_000);
  // one with a new refresh token
  const r2 = rig({ stored: goodLogin({ exp: 1_000_000 }), tidal: async () => tokenAnswer() });
  await r2.auth.token();
  assert.strictEqual(r2.saved[0].refresh, "ref-secret-2");
  // an access token 61 s from its end needs nothing
  const r3 = rig({ stored: goodLogin({ exp: 1_000_000 + 61_000 }) });
  assert.strictEqual(await r3.auth.token(), "acc-secret-1");
  assert.strictEqual(r3.log.length, 0);
  // force: even a good one is traded
  const r4 = rig({ stored: goodLogin(), tidal: async () => tokenAnswer() });
  assert.strictEqual(await r4.auth.token({ force: true }), "acc-secret-2");
});

test("ten calls at once make one refresh", async () => {
  let release; const hold = new Promise((res) => { release = res; });
  const r = rig({ stored: goodLogin({ exp: 1_000_000 }), tidal: async () => { await hold; return tokenAnswer(); } });
  const calls = Array.from({ length: 10 }, () => r.auth.token());
  await new Promise((res) => setTimeout(res, 10));
  release();
  assert.deepStrictEqual(await Promise.all(calls), Array(10).fill("acc-secret-2"));
  assert.strictEqual(r.tokenCalls().length, 1);
  assert.strictEqual(r.saved.length, 1);
});

test("a refresh answered 500, 429 or never keeps the login, throws and is not repeated for 60 s", async () => {
  for (const [label, answer, want, error] of [
    ["500", () => json(500, "boom acc-secret-1"), "td_offline", "server"],
    ["503", () => json(503, {}), "td_offline", "server"],
    ["429", () => json(429, {}, { "retry-after": "5" }), "td_busy"],
    ["a network error", () => { throw new Error("socket hang up ref-secret-1"); }, "td_offline", "network"],
    ["400 with another error", () => json(400, { error: "temporarily_unavailable" }), "td_refused"],
    ["200 with no token", () => json(200, { nope: 1 }), "td_unreadable"],
  ]) {
    const r = rig({ stored: goodLogin({ exp: 1_000_000 }), tidal: async () => answer() });
    const e = await failure(r.auth.token());
    assert.strictEqual(e.code, want, label);
    if (error) assert.strictEqual(e.vars.error, error, label);
    clean(e, label);
    assert.strictEqual(r.auth.status().state, "connected", label + ": the login stays");
    assert.strictEqual(r.cleared, 0, label);
    assert.strictEqual(r.saved.length, 0, label);
    assert.strictEqual(r.tokenCalls().length, 1);
    r.clock += 59_000;
    assert.strictEqual(await code(r.auth.token()), want, label + " (again)");
    assert.strictEqual(r.tokenCalls().length, 1, label + ": no request within 60 s");
    r.clock += 2_000;
    await code(r.auth.token());
    assert.strictEqual(r.tokenCalls().length, 2, label + ": asked again after 60 s");
  }
  // never: the limit ends it (the stand-in clock of the limit fires)
  let fire; const timer = new Promise((res) => { fire = res; });
  const r = rig({ stored: goodLogin({ exp: 1_000_000 }), tidal: () => never(), sleep: () => timer });
  const p = failure(r.auth.token());
  await new Promise((res) => setTimeout(res, 10));
  fire();
  const e = await p;
  assert.deepStrictEqual([e.code, e.vars], ["td_offline", { error: "timeout" }]);
  assert.strictEqual(r.auth.status().state, "connected");
  assert.strictEqual(r.cleared, 0);
});

test("a long Retry-After holds the retry back as long (up to 15 minutes)", async () => {
  const r = rig({ stored: goodLogin({ exp: 1_000_000 }), tidal: async () => json(429, {}, { "retry-after": "600" }) });
  assert.strictEqual(await code(r.auth.token()), "td_busy");
  r.clock += 599_000;
  assert.strictEqual(await code(r.auth.token()), "td_busy");
  assert.strictEqual(r.tokenCalls().length, 1);
  r.clock += 2_000;
  await code(r.auth.token());
  assert.strictEqual(r.tokenCalls().length, 2);
});

test("only the agreed answers end a login, once; then calls throw td_expired with no request", async () => {
  for (const [status, body, ends] of [
    [400, { error: "invalid_grant" }, true], [400, { error: "unauthorized_client" }, true], [400, { error: "invalid_request" }, true],
    [401, { error: "access_denied" }, true], [401, { error: "invalid_client" }, true],
    [401, { error: "invalid_grant" }, false], [400, { error: "access_denied" }, false], [401, {}, false], [403, { error: "access_denied" }, false], [400, "<html>", false],
  ]) {
    const r = rig({ stored: goodLogin({ exp: 1_000_000 }), tidal: async () => json(status, body) });
    const e = await failure(r.auth.token());
    const label = status + " " + JSON.stringify(body);
    if (!ends) { assert.strictEqual(r.auth.status().state, "connected", label); assert.strictEqual(r.cleared, 0, label); assert.strictEqual(e.code, "td_refused", label); continue; }
    assert.strictEqual(e.code, "td_expired", label);
    assert.deepStrictEqual(r.auth.status(), { state: "expired", kept: true }, label);
    assert.strictEqual(r.cleared, 1, label);
    assert.strictEqual(r.stored, null);
    assert.strictEqual(r.auth.account(), null);
    assert.strictEqual(await code(r.auth.token()), "td_expired");
    assert.strictEqual(await code(r.auth.token({ force: true })), "td_expired");
    assert.strictEqual(r.log.length, 1, label + ": once");
    assert.strictEqual(r.cleared, 1, label);
  }
});

test("a login with no refresh token is expired when its access token ends", async () => {
  const r = rig({ stored: goodLogin({ refresh: undefined, exp: 1_000_000 + 30_000 }) });
  assert.strictEqual(await r.auth.token(), "acc-secret-1", "still good for 30 s");
  r.clock += 31_000;
  assert.strictEqual(await code(r.auth.token()), "td_expired");
  assert.strictEqual(r.auth.status().state, "expired");
  assert.strictEqual(r.log.length, 0);
  // a refused token with nothing to refresh it with is the end too
  const r2 = rig({ stored: goodLogin({ refresh: undefined }) });
  assert.strictEqual(await code(r2.auth.token({ force: true })), "td_expired");
});

test("a disconnect during a refresh leaves nothing saved, and so does a new login", async () => {
  let release; const hold = new Promise((res) => { release = res; });
  const r = rig({ stored: goodLogin({ exp: 1_000_000 }), tidal: async () => { await hold; return tokenAnswer(); } });
  const p = failure(r.auth.token());
  await new Promise((res) => setTimeout(res, 10));
  const e0 = r.auth.epoch();
  r.auth.disconnect();
  assert.ok(r.auth.epoch() > e0);
  release();
  const e = await p;
  assert.strictEqual(e.code, "td_changing");
  assert.strictEqual(r.saved.length, 0);
  assert.strictEqual(r.stored, null);
  assert.strictEqual(r.auth.account(), null);
  assert.strictEqual(await code(r.auth.token()), "td_sign_in");
  // a login that ends under a refresh in flight: the dead refresh's answer is dropped too
  let rel2; const hold2 = new Promise((res) => { rel2 = res; });
  const r2 = rig({ stored: goodLogin({ exp: 1_000_000 }), tidal: async (u) => { if (u.endsWith("/users/me")) return meAnswer(); await hold2; return tokenAnswer(); }, window: goodWindow });
  const p2 = failure(r2.auth.token());
  await new Promise((res) => setTimeout(res, 10));
  const c = r2.auth.connect();
  await new Promise((res) => setTimeout(res, 10));
  rel2();
  assert.strictEqual((await p2).code, "td_changing");
  await c;
  assert.strictEqual(r2.auth.account().id, "u-1");
});

test("disconnect clears the store and the memory and makes no request at all", () => {
  const r = rig({ stored: goodLogin() });
  assert.strictEqual(r.auth.status().state, "connected");
  const e0 = r.auth.epoch();
  assert.deepStrictEqual(r.auth.disconnect(), { state: "none", kept: true });
  assert.ok(r.auth.epoch() > e0);
  assert.strictEqual(r.cleared, 1);
  assert.strictEqual(r.log.length, 0, "TIDAL documents no revoke call: none is made");
  assert.strictEqual(r.auth.account(), null);
});

test("a login that cannot be kept lives in memory: kept is false; a file that cannot be read is unreadable and left alone", async () => {
  let r = rig({ tidal: goodTidal(), window: goodWindow, persistent: false });
  assert.deepStrictEqual(await r.auth.connect(), { state: "connected", name: "Kora", kept: false });
  assert.strictEqual(await r.auth.token(), "acc-secret-2");
  r = rig({ stored: "unreadable" });
  assert.deepStrictEqual(r.auth.status(), { state: "unreadable", kept: true });
  assert.strictEqual(await code(r.auth.token()), "td_sign_in");
  assert.strictEqual(r.cleared, 0, "the file is left as it is");
  r = rig({ stored: { nonsense: true } });
  assert.strictEqual(r.auth.status().state, "unreadable");
  // the next login replaces it
  r = rig({ stored: "unreadable", tidal: goodTidal(), window: goodWindow });
  assert.strictEqual((await r.auth.connect()).state, "connected");
  assert.strictEqual(r.saved.length, 1);
  // a store that throws is an unreadable one
  const bad = tidalAuth({ fetch: async () => json(500, {}), store: { load() { throw new Error("keychain said no"); }, save: () => true, clear() {} }, openLogin: async () => null, closeLogin() {} });
  assert.strictEqual(bad.status().state, "unreadable");
});

test("no token, code or verifier is in any error or status", async () => {
  const cases = [];
  for (const tidal of [
    async () => json(500, "acc-secret-1 ref-secret-1 code-secret-1"),
    async () => { throw new Error("failed https://auth.tidal.com/v1/oauth2/token?code=code-secret-1&code_verifier=x"); },
    async () => json(400, { error: "invalid_grant", error_description: "ref-secret-1" }),
    async () => json(429, "acc-secret-1"),
  ]) {
    const r = rig({ stored: goodLogin({ exp: 1_000_000 }), tidal });
    cases.push(await failure(r.auth.token()));
    clean(r.auth.status(), "status");
    const c = rig({ tidal, window: goodWindow });
    cases.push(await failure(c.auth.connect()));
    clean(c.auth.status(), "status");
  }
  for (const e of cases) { clean(e, e.code); clean(String(e.stack), e.code + " stack"); assert.ok(!/https?:/.test(e.message), e.code + ": no URL in " + e.message); }
  const r = rig({ stored: goodLogin() });
  assert.ok(!JSON.stringify(r.auth.status()).match(/secret/));
  assert.ok(!JSON.stringify(r.auth.account()).match(/secret/));
});

// ---------------- the end ----------------

(async () => {
  for (const run of pending) await run();
  assert.strictEqual(netCalls, 0, "the global fetch was never called");
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
