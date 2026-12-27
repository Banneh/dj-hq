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

test("Cancel ends an attempt that is waiting for TIDAL's token or the account: nothing is saved, the status is not connecting, a new Connect works", async () => {
  for (const [label, which] of [["the token", "/oauth2/token"], ["the account", "/users/me"]]) {
    let release; const hold = new Promise((res) => { release = res; });
    const r = rig({ window: goodWindow, tidal: async (url) => {
      if (url.includes("/oauth2/token")) { if (which === "/oauth2/token") await hold; return tokenAnswer(); }
      if (which === "/users/me") await hold;
      return meAnswer();
    } });
    const c = r.auth.connect();
    for (let i = 0; i < 50 && !r.log.some((x) => x.url.includes(which)); i++) await new Promise((res) => setTimeout(res, 5));
    assert.ok(r.log.some((x) => x.url.includes(which)), label + ": the request is out");
    assert.strictEqual(r.auth.status().state, "connecting");
    r.auth.cancel();
    assert.strictEqual(r.auth.status().state, "none", label + ": no longer connecting at once");
    release();
    assert.strictEqual((await c).state, "none", label);
    assert.strictEqual(r.saved.length, 0, label + ": nothing saved");
    assert.strictEqual(r.auth.account(), null, label);
    // a new Connect after it is a new attempt that works
    const again = await r.auth.connect();
    assert.strictEqual(again.state, "connected", label + ": connect again");
    assert.strictEqual(r.saved.length, 1);
  }
  // Cancel with nothing to cancel, or after the login: it leaves a login alone
  const r = rig({ stored: goodLogin() });
  r.auth.cancel();
  assert.strictEqual(r.auth.status().state, "connected");
});

test("a cancelled attempt's late answer does not close the window of the Connect after it", async () => {
  let release; const hold = new Promise((res) => { release = res; });
  let openSecond; const second = new Promise((res) => { openSecond = res; });
  let n = 0;
  const r = rig({
    tidal: async (url) => { if (url.includes("/oauth2/token")) { if (!r.tokenHeld) { r.tokenHeld = true; await hold; } return tokenAnswer(); } return meAnswer(); },
    window: async (u) => (++n === 1 ? goodWindow(u) : (await second, goodWindow(u))),
  });
  const first = r.auth.connect();
  for (let i = 0; i < 50 && !r.tokenHeld; i++) await new Promise((res) => setTimeout(res, 5));
  assert.ok(r.tokenHeld, "the first attempt waits for its token");
  r.auth.cancel();
  const again = r.auth.connect();   // a new window, waiting for the user
  for (let i = 0; i < 50 && r.opened.length < 2; i++) await new Promise((res) => setTimeout(res, 5));
  assert.strictEqual(r.opened.length, 2, "the second window is open");
  const closedBefore = r.closed;
  release();
  assert.strictEqual((await first).state, "none");
  assert.strictEqual(r.closed, closedBefore, "the first attempt's end left the second window alone");
  openSecond();
  assert.strictEqual((await again).state, "connected");
  assert.ok(r.closed > closedBefore, "the second attempt closes its own window when it ends");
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

// ======================================================================================================
// the source
// ======================================================================================================

const td = require("../dist/sources/tidal");
const fx = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "tidal", n + ".json"), "utf8"));
const clone = (o) => JSON.parse(JSON.stringify(o));

/** a login of the stand-in kind: what the source asks of tidalauth (account, status, epoch, token) */
function stubAuth() {
  const a = { _epoch: 1, _acc: { id: "u-777", name: "Kora", country: "DE" }, _state: "connected", tokens: [] };
  Object.assign(a, {
    epoch: () => a._epoch, account: () => a._acc, status: () => ({ state: a._state, kept: true }),
    token: async (o) => { a.tokens.push(o?.force ? "force" : "plain"); return "stub-token"; },
    logout(state = "expired") { a._acc = null; a._state = state; a._epoch++; },
    login(acc) { a._acc = acc; a._state = "connected"; a._epoch++; },
  });
  return a;
}
/** a clock whose sleeps cost nothing: they only move the time. The 20 s limit of a request fires only when `fire()` says. */
function fakeClock() {
  const c = { t: 5_000_000, slept: [], limits: [] };
  c.now = () => c.t;
  c.sleep = (ms) => { if (ms === 20000) return new Promise((res) => c.limits.push(res)); c.slept.push(ms); c.t += ms; return Promise.resolve(); };
  c.fire = () => { for (const r of c.limits.splice(0)) r(); };
  return c;
}

/** a playlist of n tracks as TIDAL's pages of `size`: a model with `record` (a document or a function) and `pages` ({cursor, doc}) */
function synth(id, n, { size = 20, name = "Synthetic" } = {}) {
  const ids = Array.from({ length: n }, (_, i) => `s${id}-${String(i + 1).padStart(3, "0")}`);
  const res = (t, i) => [
    { id: t, type: "tracks", attributes: { title: "Synthetic Track " + String(i + 1).padStart(3, "0"), duration: "PT3M" }, relationships: { artists: { data: [{ id: "ar" + t, type: "artists" }] } } },
    { id: "ar" + t, type: "artists", attributes: { name: "Synth Artist " + String(i + 1).padStart(3, "0") } },
  ];
  const pages = [];
  for (let p = 0; p * size < n; p++) {
    const from = p * size, part = ids.slice(from, from + size);
    pages.push({
      cursor: p ? "c" + (p + 1) : null,
      doc: {
        data: part.map((t) => ({ id: t, type: "tracks", meta: { itemId: "it-" + t } })), included: part.flatMap((t, k) => res(t, from + k)),
        links: { self: `/playlists/${id}/relationships/items`, ...(from + size < n ? { next: `/playlists/${id}/relationships/items?page%5Bcursor%5D=c${p + 2}&countryCode=DE` } : {}) }, meta: { revision: "r1" },
      },
    });
  }
  if (!pages.length) pages.push({ cursor: null, doc: { data: [], links: { self: `/playlists/${id}/relationships/items` }, meta: { revision: "r1" } } });
  return { id, ids, record: { data: { id, type: "playlists", attributes: { name, numberOfItems: n, lastModifiedAt: "2026-03-03T00:00:00.000Z" } } }, pages };
}

/** TIDAL, as a stand-in: serves the models (by playlist id) and the collection; `hooks` see every request first and may answer it */
function tidalServer(clock, models = {}, collection = null) {
  const s = { log: [], starts: [], hooks: [], models, collection };
  s.fetch = async (url, init) => {
    const u = new URL(url);
    const rel = decodeURIComponent(u.pathname.replace(/^\/v2/, ""));
    const rec = { url, rel, u, cursor: u.searchParams.get("page[cursor]"), headers: init.headers, n: s.log.length, items: rel.endsWith("/relationships/items") };
    s.log.push(rec); s.starts.push(clock.now());
    for (const h of s.hooks) { const r = await h(rec, s); if (r) return r; }
    const m = rel.match(/^\/playlists\/([^/]+)(\/relationships\/items)?$/);
    if (m && s.models[m[1]]) {
      const model = s.models[m[1]];
      if (!m[2]) return json(200, typeof model.record === "function" ? model.record(rec) : model.record);
      const page = model.pages.find((p) => p.cursor === rec.cursor);
      return page ? json(200, page.doc) : json(404, {});
    }
    if (s.collection && rel === "/userCollectionTracks/me") return json(200, { data: s.collection.record.data });
    if (s.collection && rel === "/userCollectionTracks/me/relationships/items") {
      const page = s.collection.pages.find((p) => p.cursor === rec.cursor);
      return page ? json(200, page.doc) : json(404, {});
    }
    return json(404, {});
  };
  return s;
}
/** a rig: stub login, clock and TIDAL, wired into the source */
function wire(models = {}, collection = null) {
  const auth = stubAuth(), clock = fakeClock(), server = tidalServer(clock, models, collection);
  td.setTidalAuth(auth); td.setClock(clock); td.setFetch(server.fetch);
  return { auth, clock, server };
}
const unwire = () => { td.setTidalAuth(null); td.setClock(null); td.setFetch(null); };
const link = (id) => "https://tidal.com/browse/playlist/" + id;

// ---------------- the links ----------------

test("a playlist link is recognised in every spelling of the host and path", () => {
  const id = "9d1f0c6e-0a52-4b61-8c4e-2f2a1b0c0001";
  for (const l of [`https://tidal.com/browse/playlist/${id}`, `https://tidal.com/playlist/${id}`, `https://www.tidal.com/playlist/${id}`, `https://listen.tidal.com/playlist/${id}`,
    `http://tidal.com/playlist/${id}/`, `https://tidal.com/playlist/${id}/u`, `https://tidal.com/browse/playlist/${id}/u/`, `https://tidal.com/playlist/${id}?u=1&si=x#frag`, `  https://TIDAL.com/playlist/${id}  `])
    assert.deepStrictEqual([l, td.tidal.recognise(l)?.key, td.tidal.recognise(l)?.url], [l, "tidal:" + id, link(id)]);
  assert.strictEqual(td.tidal.recognise("https://tidal.com/playlist/12345")?.key, "tidal:12345", "ids are opaque text");
  const user = td.tidal.recognise("https://listen.tidal.com/my-collection/tracks#u-777");
  assert.deepStrictEqual([user.key, user.url], ["tidal:collection:u-777", "https://tidal.com/my-collection/tracks#u-777"]);
});

test("links that are not a TIDAL playlist are not recognised, and TIDAL's own others say why", () => {
  for (const l of ["https://tidal.com/", "https://tidal.com/browse", "https://tidal.com/playlist/", "https://tidal.com/playlist/a%20b", "https://tidal.com/playlist/" + "x".repeat(65),
    "https://tidal.com.evil.test/playlist/abc", "https://evil.test/?u=https://tidal.com/playlist/abc", "https://user@tidal.com/playlist/abc", "https://tidal.com:8443/playlist/abc",
    "https://tidal.com/playlist/abc/def", "https://tidal.com/us/playlist/abc", "https://soundcloud.com/a/sets/b", "javascript:alert(1)", "not a link", "", "ftp://tidal.com/playlist/abc"])
    assert.strictEqual(td.tidal.recognise(l), null, l);
  for (const l of ["https://tidal.com/album/123", "https://tidal.com/browse/album/123", "https://tidal.com/artist/77", "https://tidal.com/browse/track/55", "https://tidal.com/track/55",
    "https://tidal.com/mix/00abc", "https://tidal.com/video/9", "https://tidal.com/my-collection/tracks", "https://tidal.com/my-collection/tracks#", "https://tidal.com/my-collection/tracks#a%20b",
    "https://tidal.com/my-collection/albums#u-1", "https://tidal.com/my-collection"])
    assert.throws(() => td.tidal.recognise(l), (e) => e.code === "td_list_unsupported", l);
  assert.strictEqual(td.tidal.isLink("https://tidal.com/album/123"), true);
  assert.strictEqual(td.tidal.isLink("https://tidal.com.evil.test/x"), false);
  assert.strictEqual(td.tidal.isLink("https://tidal.com:1/x"), false);
  assert.strictEqual(sources.recogniseOther("https://tidal.com/playlist/abc").source.id, "tidal");
  assert.strictEqual(core.playlistKey("https://listen.tidal.com/playlist/abc"), "tidal:abc");
  assert.strictEqual(sources.recogniseOther("https://www.youtube.com/playlist?list=PLabc").source.id, "youtube");
});

test("only a canonical track or playlist link of TIDAL may go into a handler", () => {
  for (const l of ["https://tidal.com/browse/track/55", "https://tidal.com/browse/playlist/abc-1_x", "https://tidal.com/my-collection/tracks#u-777"]) assert.strictEqual(td.tidal.linkOk(l), true, l);
  for (const l of ["javascript:alert(1)", "http://tidal.com/browse/track/55", "https://listen.tidal.com/track/55", "https://tidal.com/browse/track/5'+alert(1)+'", "https://tidal.com/browse/album/5", "https://evil.test/browse/track/55"])
    assert.strictEqual(td.tidal.linkOk(l), false, l);
});

test("track ids are text of the agreed form; nothing reads them as numbers", () => {
  const { isTrackId, idIn, idOut } = require("../dist/trackid");
  for (const v of ["tidal:123456789012345678901", "tidal:abc-DEF_1", "tidal:" + "x".repeat(64)]) assert.strictEqual(isTrackId(v), true, v);
  for (const v of ["tidal:", "tidal:a b", "tidal:" + "x".repeat(65), "tidal:a/b", "tidalx:abc"]) assert.strictEqual(isTrackId(v), false, v);
  assert.strictEqual(idIn("tidal:123456789012345678901"), "tidal:123456789012345678901");
  assert.strictEqual(idOut("tidal:123456789012345678901"), "tidal:123456789012345678901");
});

// ---------------- nothing without a login ----------------

test("with no login machinery, no login or an ended one nothing is asked of TIDAL; asking says why", async () => {
  const clock = fakeClock(), server = tidalServer(clock);
  td.setClock(clock); td.setFetch(server.fetch);
  try {
    td.setTidalAuth(null);
    assert.throws(() => td.tidal.ready(), (e) => e.code === "td_unavailable");
    assert.strictEqual(await code(td.tidal.read(link("abc"), null)), "td_unavailable");
    const a = stubAuth(); td.setTidalAuth(a);
    td.tidal.ready();
    a.logout("none");
    assert.throws(() => td.tidal.ready(), (e) => e.code === "td_sign_in");
    assert.strictEqual(await code(td.tidal.read(link("abc"), null)), "td_sign_in");
    assert.strictEqual(await code(td.lists()), "td_sign_in");
    a.logout("expired");
    assert.strictEqual(await code(td.tidal.read(link("abc"), null)), "td_expired");
    // a link that is no playlist fails as that, with no login needed
    assert.strictEqual(await code(td.tidal.read("https://tidal.com/nope", null)), "url_not_full");
    assert.strictEqual(server.log.length, 0);
    assert.deepStrictEqual(a.tokens, []);
    // adding without a login adds no folder and no library
    const before = JSON.stringify([core.STATE.libraries.map((l) => l.id), core.STATE.collection]);
    assert.strictEqual(await code(core.libraryOp({ op: "add", url: link("abc"), dir: fs.mkdtempSync(path.join(tmp, "nofolder-")) })), "td_expired");
    a.logout("none");
    assert.strictEqual(await code(core.libraryOp({ op: "add", url: link("abc") })), "td_sign_in");
    assert.strictEqual(await code(core.libraryOp({ op: "add", url: "https://tidal.com/album/1" })), "td_list_unsupported");
    assert.strictEqual(JSON.stringify([core.STATE.libraries.map((l) => l.id), core.STATE.collection]), before);
    assert.strictEqual(server.log.length, 0);
  } finally { unwire(); }
});

// ---------------- reading ----------------

test("a playlist is read into rows in TIDAL's order, and what is asked of TIDAL is exactly what the guide says", async () => {
  const f = fx("playlist-basic");
  const { auth, clock, server } = wire({ [f.id]: f });
  try {
    const listed = await td.tidal.list(link(f.id));
    assert.ok(Object.isFrozen(listed) && Object.isFrozen(listed.entries), "immutable");
    assert.strictEqual(listed.epoch, auth.epoch());
    assert.deepStrictEqual(server.log.map((r) => [r.rel, r.cursor]), [[`/playlists/${f.id}`, null], [`/playlists/${f.id}/relationships/items`, null], [`/playlists/${f.id}/relationships/items`, "cur-2"], [`/playlists/${f.id}`, null]]);
    const [rec, p1, p2] = server.log;
    for (const r of server.log) {
      assert.ok(r.url.startsWith("https://openapi.tidal.com/v2/"), r.url);
      assert.deepStrictEqual(r.headers, { accept: "application/vnd.api+json", authorization: "Bearer stub-token" });
      assert.strictEqual(r.u.searchParams.get("countryCode"), "DE");
    }
    assert.deepStrictEqual([...rec.u.searchParams.keys()], ["countryCode"]);
    assert.strictEqual(p1.u.searchParams.get("include"), "items.tracks:artists,items.tracks:albums.coverArt");
    assert.strictEqual(p2.u.searchParams.get("include"), "items.tracks:artists,items.tracks:albums.coverArt", "the cursor goes onto our own first URL");
    assert.ok(p2.url.startsWith("https://openapi.tidal.com/v2/playlists/"), "the relative link's missing /v2 is no problem");
    // at least 500 ms between the starts of any two requests
    for (let i = 1; i < server.starts.length; i++) assert.ok(server.starts[i] - server.starts[i - 1] >= 500, "gap " + i);
    const r = td.tidal.merge(listed, null);
    assert.strictEqual(r.playlist.title, "Warm-up house");
    assert.strictEqual(r.playlist.url, link(f.id));
    const blue = "tidal:123456789012345678901";
    assert.deepStrictEqual(r.playlist.tracks.map((t) => t.id), [blue, "tidal:kick-it_02", "tidal:5551234"], "a track listed twice is one row, at its first place");
    assert.deepStrictEqual(r.ids, [blue, "tidal:kick-it_02", "tidal:v-9", "tidal:5551234", "tidal:ghost-1"], "every identifier is listed, videos and unreadable ones too");
    assert.strictEqual(r.unreadable, 2, "a video and a track with no resource");
    const [a, b, c] = r.playlist.tracks;
    assert.deepStrictEqual(a, { id: blue, title: "Blue Hour (Extended Mix)", user: "Kora Lind", pub_artist: "Kora Lind, Ned Vale", dur: 372, url: "https://tidal.com/browse/track/123456789012345678901",
      art: "https://resources.example.test/ar-1/320x320.jpg", added: 0 });
    assert.deepStrictEqual([b.title, b.user, b.pub_artist, b.dur, b.art], ["Kick It - Reprise", "Milo Park", "Milo Park", 245, ""]);
    assert.deepStrictEqual([c.title, c.dur, c.art], ["Plain Title (Extended Mix)", 3723, "https://resources.example.test/ar-3/160x160.jpg"]);
    // the first read of a playlist notes no time; later reads give a new track the time they saw it, and an old one its own
    const t0 = clock.now();
    const prev = { title: "x", url: link(f.id), tracks: [{ ...a, added: 111 }] };
    const r2 = td.tidal.merge(listed, prev);
    assert.deepStrictEqual(r2.playlist.tracks.map((t) => t.added), [111, t0, t0]);
    assert.strictEqual(server.log.length, 4);
  } finally { unwire(); }
});

test("a length with a fraction of a second is kept to the millisecond", async () => {
  const f = fx("playlist-basic");
  const items = f.pages[0].doc.included.filter((x) => x.type === "tracks");
  items[0].attributes.duration = "PT6M12.4S";
  const { server } = wire({ [f.id]: f });
  try {
    const [a] = td.tidal.merge(await td.tidal.list(link(f.id)), null).playlist.tracks;
    assert.deepStrictEqual([a.dur, a.dur_ms], [372, 372400]);
  } finally { unwire(); }
});

test("two reads of one link at once share one run, and a read can be merged more than once", async () => {
  const f = fx("playlist-basic");
  const { server } = wire({ [f.id]: f });
  try {
    const [a, b] = await Promise.all([td.tidal.list(link(f.id)), td.tidal.list("https://tidal.com/playlist/" + f.id)]);
    assert.strictEqual(a, b);
    assert.strictEqual(server.log.length, 4);
    assert.deepStrictEqual(td.tidal.merge(a, null), td.tidal.merge(a, null));
    await td.tidal.list(link(f.id));
    assert.strictEqual(server.log.length, 8, "a later read is a new run");
  } finally { unwire(); }
});

test("the collection's tracks are read under their own key; another account's collection is refused with no request", async () => {
  const c = fx("collection-basic");
  const { server } = wire({}, c);
  try {
    const r = await td.tidal.read("https://tidal.com/my-collection/tracks#u-777", null);
    assert.strictEqual(r.playlist.title, "My TIDAL collection");
    assert.strictEqual(r.playlist.url, "https://tidal.com/my-collection/tracks#u-777");
    assert.deepStrictEqual(r.playlist.tracks.map((t) => [t.id, t.title, t.user, t.dur, t.art]), [
      ["tidal:col-1", "Collected One", "Collector", 180, "https://resources.example.test/ar-c/320x320.jpg"], ["tidal:col-2", "Collected Two", "Collector", 150, "https://resources.example.test/ar-c/320x320.jpg"]]);
    assert.deepStrictEqual(server.log.map((x) => x.rel), ["/userCollectionTracks/me", "/userCollectionTracks/me/relationships/items", "/userCollectionTracks/me"]);
    assert.strictEqual(server.log[1].u.searchParams.get("include"), "items.artists,items.albums.coverArt");
    const n = server.log.length;
    assert.strictEqual(await code(td.tidal.read("https://tidal.com/my-collection/tracks#someone-else", null)), "td_other_account");
    assert.strictEqual(server.log.length, n);
  } finally { unwire(); }
});

test("the account's country is left out of the requests when it is unknown", async () => {
  const f = fx("playlist-basic");
  const { auth, server } = wire({ [f.id]: f });
  try {
    auth._acc = { id: "u-777", name: "Kora", country: "" };
    await td.tidal.list(link(f.id));
    assert.ok(server.log.every((r) => !r.u.searchParams.has("countryCode")));
  } finally { unwire(); }
});

// ---------------- the requests: waits, refusals, limits ----------------

test("a 401 gets one new token and one repeat, then td_refused; a 403 and other refusals say so; a 404 is td_not_found", async () => {
  const f = fx("playlist-basic");
  const { auth, server } = wire({ [f.id]: f });
  try {
    let n = 0;
    server.hooks.push((rec) => { if (rec.n === 0 && n++ === 0) return json(401, {}); });
    assert.ok(await td.tidal.list(link(f.id)));
    assert.deepStrictEqual(auth.tokens.slice(0, 3), ["plain", "force", "plain"], "one forced token, then the repeat");
    server.hooks.length = 0; server.log.length = 0; auth.tokens.length = 0;
    server.hooks.push(() => json(401, {}));
    assert.deepStrictEqual(await code(td.tidal.list(link(f.id))), "td_refused");
    assert.strictEqual(server.log.length, 2, "one repeat");
    assert.strictEqual(auth.tokens.filter((t) => t === "force").length, 1);
    for (const [status, want] of [[403, "td_refused"], [404, "td_not_found"], [400, "td_refused"], [418, "td_refused"]]) {
      server.hooks.length = 0; server.hooks.push(() => json(status, { errors: [{ detail: "stub-token" }] }));
      const e = await failure(td.tidal.list(link(f.id)));
      assert.strictEqual(e.code, want, String(status));
      assert.ok(!/stub-token/.test(e.message + JSON.stringify(e.vars || {})), "no body in the error");
    }
    server.hooks.length = 0; server.hooks.push(() => json(200, "<html>nope</html>"));
    assert.strictEqual(await code(td.tidal.list(link(f.id))), "td_unreadable");
    server.hooks.length = 0; server.hooks.push(() => json(200, "[1]"));
    assert.strictEqual(await code(td.tidal.list(link(f.id))), "td_unreadable");
  } finally { unwire(); }
});

test("a network error or a 5xx is repeated once after a second, then it is td_offline", async () => {
  const f = fx("playlist-basic");
  const { clock, server } = wire({ [f.id]: f });
  try {
    server.hooks.push((rec) => { if (rec.n === 0) throw new Error("ECONNRESET"); });
    assert.ok(await td.tidal.list(link(f.id)));
    assert.ok(clock.slept.includes(1000));
    server.hooks.length = 0; server.log.length = 0;
    server.hooks.push(() => json(502, {}));
    const e = await failure(td.tidal.list(link(f.id)));
    assert.deepStrictEqual([e.code, e.vars], ["td_offline", { error: "server" }]);
    assert.strictEqual(server.log.length, 2);
    server.hooks.length = 0; server.log.length = 0;
    server.hooks.push(() => { throw new Error("ECONNRESET https://openapi.tidal.com/v2/x"); });
    const e2 = await failure(td.tidal.list(link(f.id)));
    assert.deepStrictEqual([e2.code, e2.vars], ["td_offline", { error: "network" }]);
    assert.ok(!/https?:/.test(e2.message));
  } finally { unwire(); }
});

test("an answer whose body never ends is cut at the limit", async () => {
  const f = fx("playlist-basic");
  const { clock, server } = wire({ [f.id]: f });
  try {
    // the headers come, the body never does
    server.hooks.push(() => { setTimeout(() => clock.fire(), 5); return { status: 200, headers: { get: () => null }, text: () => new Promise(() => {}) }; });
    const e = await failure(td.tidal.list(link(f.id)));
    assert.deepStrictEqual([e.code, e.vars], ["td_offline", { error: "timeout" }]);
  } finally { unwire(); }
});

test("a 429 that asks for 10 s or less is waited out, at most three times a read; none stops every request for 60 s", async () => {
  const f = fx("playlist-basic");
  const { clock, server } = wire({ [f.id]: f });
  try {
    let left = 3;
    server.hooks.push((rec) => { if (left-- > 0) return json(429, {}, { "retry-after": "2" }); });
    assert.ok(await td.tidal.list(link(f.id)));
    assert.strictEqual(clock.slept.filter((x) => x === 2000).length, 3);
    // a fourth in one read: td_busy
    server.hooks.length = 0; server.log.length = 0; clock.slept.length = 0;
    server.hooks.push(() => json(429, {}, { "retry-after": "1" }));
    assert.strictEqual(await code(td.tidal.list(link(f.id))), "td_busy");
    assert.strictEqual(clock.slept.filter((x) => x === 1000).length, 3);
    assert.strictEqual(server.log.length, 4);
    // now the request time is shut: none goes out, whatever asks
    const n = server.log.length;
    assert.strictEqual(await code(td.tidal.list(link(f.id))), "td_busy");
    assert.strictEqual(await code(td.lists()), "td_busy");
    assert.strictEqual(server.log.length, n, "no request while not before lies ahead");
    clock.t += 55_000;
    assert.strictEqual(await code(td.tidal.list(link(f.id))), "td_busy");
    assert.strictEqual(server.log.length, n);
    clock.t += 10_000;
    server.hooks.length = 0;
    assert.ok(await td.tidal.list(link(f.id)), "after the wait it goes on");
  } finally { unwire(); }
});

test("a 429 with no Retry-After waits 60 s and doubles up to 15 minutes, a good answer resets it; a long one waits as asked", async () => {
  const f = fx("playlist-basic");
  const { clock, server } = wire({ [f.id]: f });
  try {
    let busy = true;
    server.hooks.push(() => busy ? json(429, {}) : undefined);
    assert.strictEqual(await code(td.tidal.list(link(f.id))), "td_busy");
    // how many seconds until the next request goes out (it is answered 429 again, and waits longer)
    const waits = [];
    for (let i = 0; i < 7; i++) {
      let step = 0;
      for (;;) {
        clock.t += 1000; step++;
        const k = server.log.length;
        await code(td.tidal.list(link(f.id)));
        if (server.log.length > k) break;
      }
      waits.push(step);
    }
    [60, 120, 240, 480, 900, 900, 900].forEach((w, i) => assert.ok(Math.abs(waits[i] - w) <= 2, `wait ${i}: ${waits}`));
    // a good answer resets it
    busy = false; clock.t += 16 * 60_000;
    assert.ok(await td.tidal.list(link(f.id)));
    busy = true; clock.t += 1000;
    assert.strictEqual(await code(td.tidal.list(link(f.id))), "td_busy");
    const k = server.log.length;
    clock.t += 65_000; busy = false;
    assert.ok(await td.tidal.list(link(f.id)));
    assert.ok(server.log.length > k, "60 s again, not the doubled wait");
    // a long Retry-After is obeyed as it is
    server.hooks.length = 0; server.hooks.push(() => json(429, {}, { "retry-after": "300" }));
    assert.strictEqual(await code(td.tidal.list(link(f.id))), "td_busy");
    const j = server.log.length;
    clock.t += 295_000;
    assert.strictEqual(await code(td.tidal.list(link(f.id))), "td_busy");
    assert.strictEqual(server.log.length, j);
    clock.t += 10_000;
    await code(td.tidal.list(link(f.id)));
    assert.ok(server.log.length > j);
  } finally { unwire(); }
});

// ---------------- the library: a read that is not provably complete changes nothing ----------------

const MUSIC = path.join(tmp, "music");
fs.mkdirSync(MUSIC, { recursive: true });
const ffmpeg = require("ffmpeg-static");
for (const n of ["Manual Pick", "Rejected One", "Kept Confirm", "Kora Lind - Blue Hour (Extended Mix)", "Milo Park - Kick It - Reprise"])
  require("child_process").execFileSync(ffmpeg, ["-nostdin", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=2", path.join(MUSIC, n + ".wav")]);
let rootAdded = false;
/** a file of the music folder, as the collection names it (its absolute path) */
const F = (n) => path.join(MUSIC, n + ".wav");
const addTo = async (id) => {
  const v = await core.libraryOp({ op: "add", url: link(id), ...(rootAdded ? {} : { dir: MUSIC }) });
  rootAdded = true;
  return v;
};
const libOf = (id) => core.STATE.libraries.find((l) => l.url === link(id));
/** the playlist and the four maps of manual choices, after a view has pruned them */
const keep = async (id) => { await core.buildView(); return JSON.stringify([libOf(id).playlist, core.STATE.assigned, core.STATE.by_hand, core.STATE.rejected, core.STATE.match_ok]); };
/** manual choices on the first three rows of a library */
function pin(id) {
  const [a, b, c] = libOf(id).playlist.tracks;
  core.STATE.assigned[a.id] = F("Manual Pick"); core.STATE.by_hand[a.id] = true;
  core.STATE.rejected[b.id] = [F("Rejected One")];
  core.STATE.match_ok[c.id] = F("Kept Confirm");
  core.saveState();
}

/** each: [what goes wrong, how it is made to (server, rig, model), the code the read must end in] */
const BREAKS = [
  ["page 2 of 3 answers 500", (s) => s.hooks.push((r) => r.cursor === "c2" ? json(500, {}) : undefined), "td_offline"],
  ["page 2 of 3 answers 429", (s) => s.hooks.push((r) => r.cursor === "c2" ? json(429, {}) : undefined), "td_busy"],
  ["page 2 of 3 answers 404", (s) => s.hooks.push((r) => r.cursor === "c2" ? json(404, {}) : undefined), "td_not_found"],
  ["page 2 of 3 never ends", (s, w) => s.hooks.push((r) => { if (r.cursor !== "c2") return; setTimeout(() => w.clock.fire(), 5); return { status: 200, headers: { get: () => null }, text: () => new Promise(() => {}) }; }), "td_offline"],
  ["page 2 of 3 is no JSON", (s) => s.hooks.push((r) => r.cursor === "c2" ? json(200, "<html>oops</html>") : undefined), "td_unreadable"],
  ["`data` is missing on page 2", (s, w, m) => { delete m.pages[1].doc.data; }, "td_unreadable"],
  ["`data` of page 2 has an item with no id", (s, w, m) => { m.pages[1].doc.data[0] = { type: "tracks" }; }, "td_unreadable"],
  ["`next` repeats a cursor", (s, w, m) => { m.pages[2].doc.links.next = m.pages[1].doc.links.next; }, "td_unreadable"],
  ["`next` has no cursor", (s, w, m) => { m.pages[1].doc.links.next = `/playlists/${m.id}/relationships/items`; }, "td_unreadable"],
  // the pagination is part of the proof (a count that TIDAL may leave out must not be what saves a short list)
  ["an empty pagination object on page 2 (no `links.self`) and TIDAL states no count", (s, w, m) => { delete m.record.data.attributes.numberOfItems; m.pages[1].doc.links = {}; }, "td_unreadable"],
  ["`links.self` of page 3 is missing and TIDAL states no count", (s, w, m) => { delete m.record.data.attributes.numberOfItems; delete m.pages[2].doc.links.self; }, "td_unreadable"],
  ["`links` is missing on page 2 and TIDAL states no count", (s, w, m) => { delete m.record.data.attributes.numberOfItems; delete m.pages[1].doc.links; }, "td_unreadable"],
  ["`links` of page 2 is a list and TIDAL states no count", (s, w, m) => { delete m.record.data.attributes.numberOfItems; m.pages[1].doc.links = []; }, "td_unreadable"],
  ["`links` of page 1 is a text and TIDAL states no count", (s, w, m) => { delete m.record.data.attributes.numberOfItems; m.pages[0].doc.links = "next"; }, "td_unreadable"],
  ["`next` of page 2 is no text and TIDAL states no count", (s, w, m) => { delete m.record.data.attributes.numberOfItems; m.pages[1].doc.links.next = 7; }, "td_unreadable"],
  ["page 2 names a next cursor in `links.meta` but has no `next`", (s, w, m) => { delete m.record.data.attributes.numberOfItems; delete m.pages[1].doc.links.next; m.pages[1].doc.links.meta = { nextCursor: "c3" }; }, "td_unreadable"],
  ["`links.meta` of page 2 is a text", (s, w, m) => { m.pages[1].doc.links.meta = "x"; }, "td_unreadable"],
  ["45 of 50 are listed", (s, w, m) => { m.pages[2].doc.data.splice(5); m.pages[2].doc.included = m.pages[2].doc.included.slice(0, 10); delete m.pages[2].doc.links.next; }, "td_incomplete"],
  ["the playlist changes during both tries", (s, w, m) => { let i = 0; m.record = () => ({ data: { ...m.rec0.data, attributes: { ...m.rec0.data.attributes, lastModifiedAt: "2026-04-0" + (i++ % 9 + 1) } } }); }, "td_changing"],
  ["an `itemId` is on two pages", (s, w, m) => { m.pages[2].doc.data[0].meta.itemId = m.pages[0].doc.data[0].meta.itemId; }, "td_changing"],
  ["a `revision` changes between pages", (s, w, m) => { m.pages[1].doc.meta.revision = "r2"; }, "td_changing"],
  ["`numberOfItems` differs before and after the pages", (s, w, m) => { let i = 0; m.record = () => ({ data: { ...m.rec0.data, attributes: { ...m.rec0.data.attributes, numberOfItems: i++ % 2 ? 51 : 50 } } }); }, "td_changing"],
  ["TIDAL answers `data: []` for a playlist with 40 rows and numberOfItems 40", (s, w, m) => { m.pages = [{ cursor: null, doc: { data: [], links: { self: "/x/relationships/items" }, meta: {} } }]; }, "td_incomplete"],
  ["the login ends between pages", (s, w) => s.hooks.push((r) => { if (r.cursor === "c2") w.auth.logout("expired"); }), "td_expired"],
  ["another account logs in between pages", (s, w) => s.hooks.push((r) => { if (r.cursor === "c2") w.auth.login({ id: "u-other", name: "Other", country: "DE" }); }), "td_changing"],
  ["a thousand pages", (s, w, m) => s.hooks.push((r) => {
    if (!r.items) return;
    const k = r.cursor ? Number(r.cursor.slice(1)) : 1;
    return json(200, { data: [{ id: "x" + k, type: "tracks", meta: { itemId: "ix" + k } }], included: [], links: { self: `/playlists/${m.id}/relationships/items`, next: `/playlists/${m.id}/relationships/items?page%5Bcursor%5D=c${k + 1}` }, meta: {} });
  }), "td_incomplete"],
];
let breakN = 0;
for (const [label, mess, want] of BREAKS) {
  test(`${label}: nothing is read, the playlist and the manual choices stay as they were`, async () => {
    const id = "brk" + ++breakN;
    const m = synth(id, label.includes("40 rows") ? 40 : 50);
    m.rec0 = clone(m.record);
    const w = wire({ [id]: m });
    try {
      await addTo(id);
      pin(id);
      const before = await keep(id);
      assert.ok(core.STATE.assigned[libOf(id).playlist.tracks[0].id], "the choice survives a view");
      const had = libOf(id).playlist.tracks.length;
      assert.strictEqual(had, m.ids.length);
      mess(w.server, w, m);
      assert.strictEqual(await code(core.refresh()), want, label);
      assert.strictEqual(await keep(id), before, label + ": unchanged");
      assert.strictEqual(libOf(id).playlist.tracks.length, had);
    } finally { unwire(); }
  });
}

test("td_incomplete says how many of how many", async () => {
  const id = "cnt1", m = synth(id, 50);
  m.pages[2].doc.data.splice(5); m.pages[2].doc.included = m.pages[2].doc.included.slice(0, 10); delete m.pages[2].doc.links.next;
  wire({ [id]: m });
  try {
    const e = await failure(td.tidal.list(link(id)));
    assert.deepStrictEqual([e.code, e.vars], ["td_incomplete", { n: 45, total: 50 }]);
  } finally { unwire(); }
});

test("an empty answer over a stored playlist is no proof when TIDAL states no count, and a true empty playlist is stored empty", async () => {
  const id = "emp1", m = synth(id, 4);
  const w = wire({ [id]: m });
  try {
    await addTo(id);
    pin(id);
    const before = await keep(id);
    delete m.record.data.attributes.numberOfItems;
    m.pages = [{ cursor: null, doc: { data: [], links: { self: "/x/relationships/items" }, meta: {} } }];
    const e = await failure(core.refresh());
    assert.deepStrictEqual([e.code, e.vars], ["td_incomplete", { n: 0, total: 4 }]);
    assert.strictEqual(await keep(id), before);
    // numberOfItems 0: the playlist is empty
    m.record.data.attributes.numberOfItems = 0;
    await core.refresh();
    assert.deepStrictEqual(libOf(id).playlist.tracks, []);
    // and a first read of an empty playlist is an empty playlist
    w.server.models.emp2 = synth("emp2", 0);
    await addTo("emp2");
    assert.deepStrictEqual(libOf("emp2").playlist.tracks, []);
    assert.strictEqual(libOf("emp2").playlist.title, "Synthetic");
  } finally { unwire(); }
});

test("a change during the first try only is read on the second; a track listed twice is one row", async () => {
  const id = "gd1", m = synth(id, 5);
  m.rec0 = clone(m.record);
  wire({ [id]: m });
  try {
    let calls = 0;
    m.record = () => { calls++; return { data: { ...m.rec0.data, attributes: { ...m.rec0.data.attributes, lastModifiedAt: calls === 2 ? "2026-05-05T00:00:00.000Z" : "2026-03-03T00:00:00.000Z" } } }; };
    await addTo(id);
    assert.strictEqual(libOf(id).playlist.tracks.length, 5);
    assert.ok(calls >= 4, "the record was asked for in both tries");
    // listed twice, with two itemIds
    m.record = m.rec0;
    m.record.data.attributes.numberOfItems = 6;
    m.pages[0].doc.data.push({ id: m.ids[1], type: "tracks", meta: { itemId: "dup-2" } });
    await core.refresh();
    assert.deepStrictEqual(libOf(id).playlist.tracks.map((t) => t.id), m.ids.map((t) => "tidal:" + t));
  } finally { unwire(); }
});

test("an unavailable track keeps its row, its place and its file; a track that was taken out goes", async () => {
  const id = "un1", m = synth(id, 5);
  wire({ [id]: m });
  try {
    await addTo(id);
    const pre = libOf(id).playlist.tracks.map((t) => ({ ...t }));
    core.STATE.assigned[pre[2].id] = F("Manual Pick"); core.STATE.by_hand[pre[2].id] = true;
    core.STATE.assigned[pre[3].id] = F("Kept Confirm"); core.STATE.by_hand[pre[3].id] = true;
    core.saveState();
    // track 3 stays listed but TIDAL no longer hands out its resource; track 4 is taken out of the playlist
    const dead = m.ids[2];
    m.pages[0].doc.included = m.pages[0].doc.included.filter((r) => r.id !== dead);
    m.pages[0].doc.data = m.pages[0].doc.data.filter((x) => x.id !== m.ids[3]);
    m.record.data.attributes.numberOfItems = 4;
    const v = await core.refresh();
    assert.strictEqual(v.fetch_report.unreadable, 1);
    const rows = libOf(id).playlist.tracks;
    assert.deepStrictEqual(rows.map((t) => t.id), [pre[0].id, pre[1].id, pre[2].id, pre[4].id]);
    assert.deepStrictEqual(rows[2], pre[2], "the row it had, in its place");
    assert.strictEqual(core.STATE.assigned[pre[2].id], F("Manual Pick"), "and its file");
    assert.ok(!(pre[3].id in core.STATE.assigned), "the one taken out loses its pin with the view");
  } finally { unwire(); }
});

test("a read that the merge rejects adds no folder, no library and does not change the active playlist", async () => {
  const good = "rj0", bad = "rj1", mg = synth(good, 3), mb = synth(bad, 4);
  wire({ [good]: mg, [bad]: mb });
  try {
    await addTo(good);
    const activeBefore = core.STATE.active;
    // listed, but not one track can be read: the merge refuses it
    mb.pages[0].doc.included = [];
    const other = path.join(tmp, "rejected-folder");
    fs.mkdirSync(other, { recursive: true });
    const snap = () => JSON.stringify([core.STATE.libraries.map((l) => l.id), core.STATE.collection.roots.map((r) => r.path), core.STATE.active]);
    const before = snap();
    const data = { op: "add", url: link(bad), dir: other };
    const ahead = core.libraryAhead(data);
    assert.ok(ahead, "a new TIDAL playlist is read ahead");
    assert.strictEqual(await code(ahead().then((listed) => core.libraryOp(data, listed))), "td_unreadable");
    assert.strictEqual(snap(), before, "no library, no collection folder, the same active playlist");
    assert.strictEqual(core.STATE.active, activeBefore);
    assert.ok(!libOf(bad), "no blank library for it");
  } finally { unwire(); }
});

test("a login that is gone or another's when the read is merged: nothing is merged", async () => {
  const f = fx("playlist-basic");
  const { auth } = wire({ [f.id]: f });
  try {
    const listed = await td.tidal.list(link(f.id));
    assert.ok(td.tidal.merge(listed, null));
    auth.login({ id: "u-other", name: "O", country: "DE" });
    assert.throws(() => td.tidal.merge(listed, null), (e) => e.code === "td_changing");
    auth.logout("expired");
    assert.throws(() => td.tidal.merge(listed, null), (e) => e.code === "td_expired");
    auth.logout("none");
    assert.throws(() => td.tidal.merge(listed, null), (e) => e.code === "td_sign_in");
    td.setTidalAuth(null);
    assert.throws(() => td.tidal.merge(listed, null), (e) => e.code === "td_unavailable");
  } finally { unwire(); }
});

test("the picker's lists: the collection first, own playlists, then saved ones, none twice", async () => {
  const L = fx("lists-basic");
  const { server } = wire({}, { record: { data: L.collection.data }, pages: [] });
  try {
    server.hooks.push((rec) => {
      if (rec.rel === "/playlists") { const p = L.own.find((x) => x.cursor === rec.cursor); return p ? json(200, p.doc) : json(404, {}); }
      if (rec.rel === "/userCollectionPlaylists/me/relationships/items") { const p = L.saved.find((x) => x.cursor === rec.cursor); return p ? json(200, p.doc) : json(404, {}); }
    });
    const r = await td.lists();
    assert.deepStrictEqual(r, {
      collection: { url: "https://tidal.com/my-collection/tracks#u-777", count: 321 },
      playlists: [
        { url: link("own-1"), name: "My house", count: 12, own: true }, { url: link("own-2"), name: "Warm-up house", count: 6, own: true },
        { url: link("own-3"), name: "Peak time", count: 30, own: true }, { url: link("sv-1"), name: "Saved by someone", count: 44, own: false },
      ],
    });
    const mine = server.log.find((x) => x.rel === "/playlists");
    assert.strictEqual(mine.u.searchParams.get("filter[owners.id]"), "me");
    const saved = server.log.find((x) => x.rel === "/userCollectionPlaylists/me/relationships/items");
    assert.deepStrictEqual([saved.u.searchParams.get("collectionView"), saved.u.searchParams.get("include")], ["FLAT", "items"]);
    assert.ok(server.log.every((x) => x.headers.authorization === "Bearer stub-token"));
  } finally { unwire(); }
});

// ---------------- names and the refresh ----------------

/** a playlist of the two tracks the names are checked with */
function namesModel(id) {
  const m = synth(id, 2);
  const inc = m.pages[0].doc.included;
  inc[0].attributes = { title: "Blue Hour", version: "Extended Mix", duration: "PT2S" };
  inc[1].attributes = { name: "Kora Lind" };
  inc[2].attributes = { title: "Kick It - Reprise", duration: "PT2S" };
  inc[3].attributes = { name: "Milo Park" };
  return m;
}

test("TIDAL names are taken as they are: 'Kick It - Reprise' is one title, a version joins the title and finds its file", async () => {
  const id = "nm1", m = namesModel(id);
  wire({ [id]: m });
  try {
    await addTo(id);
    const v = await core.buildView();
    const [blue, kick] = v.tracks;
    assert.deepStrictEqual([blue.artist, blue.title, blue.file], ["Kora Lind", "Blue Hour (Extended Mix)", F("Kora Lind - Blue Hour (Extended Mix)")]);
    assert.deepStrictEqual([kick.artist, kick.title, kick.file], ["Milo Park", "Kick It - Reprise", F("Milo Park - Kick It - Reprise")]);
    assert.ok([blue, kick].every((t) => t.name_conf === "high"));
  } finally { unwire(); }
});

test("a playlist of a source with a slow read is read ahead of the queue, the others are not", async () => {
  const id = "ah1", m = synth(id, 3);
  wire({ [id]: m });
  try {
    await addTo(id);
    const ahead = core.refreshAhead();
    assert.deepStrictEqual([ahead.id, ahead.url, typeof ahead.list], [libOf(id).id, link(id), "function"]);
    const listed = await ahead.list();
    assert.strictEqual(listed.source, "tidal");
    assert.strictEqual(listed.url, link(id));
    // no open playlist, a SoundCloud playlist or a YouTube one: refreshed as before
    const was = core.STATE.active;
    core.STATE.libraries.push({ id: "scx", uid: "5555555555555555", dir: "", url: "https://soundcloud.com/a/sets/b", playlist: null });
    core.STATE.libraries.push({ id: "ytx", uid: "6666666666666666", dir: "", url: "https://www.youtube.com/playlist?list=PLx", source: "youtube", playlist: null });
    for (const x of ["scx", "ytx"]) { core.STATE.active = x; assert.strictEqual(core.refreshAhead(), null, x); }
    core.STATE.libraries = core.STATE.libraries.filter((l) => l.id !== "scx" && l.id !== "ytx");
    core.STATE.active = was;
  } finally { unwire(); }
});

test("a refresh merges into the playlist as it is when the read is done: a manual file chosen meanwhile stays, the rows are the read's", async () => {
  const id = "rf1", m = synth(id, 4);
  wire({ [id]: m });
  try {
    await addTo(id);
    const ahead = core.refreshAhead();
    const listed = await ahead.list();
    // while the read was on: the user picked a file for a track
    const t = libOf(id).playlist.tracks[1];
    core.STATE.assigned[t.id] = F("Manual Pick"); core.STATE.by_hand[t.id] = true;
    core.saveState();
    // and TIDAL had one more track by then
    m.pages[0].doc.data.push({ id: "extra", type: "tracks", meta: { itemId: "it-extra" } });
    m.pages[0].doc.included.push({ id: "extra", type: "tracks", attributes: { title: "Extra", duration: "PT1M" }, relationships: { artists: { data: [{ id: "arx", type: "artists" }] } } }, { id: "arx", type: "artists", attributes: { name: "Xa" } });
    m.record.data.attributes.numberOfItems = 5;
    const v = await core.refresh({ id: ahead.id, url: ahead.url, listed });
    assert.strictEqual(libOf(id).playlist.tracks.length, 4, "the rows of the read that was done");
    assert.strictEqual(core.STATE.assigned[t.id], F("Manual Pick"));
    assert.deepStrictEqual(v.fetch_report, { unreadable: 0, gone: 0 });
    // the next read has the new track
    await core.refresh();
    assert.strictEqual(libOf(id).playlist.tracks.length, 5);
    assert.strictEqual(core.STATE.assigned[t.id], F("Manual Pick"));
  } finally { unwire(); }
});

test("a refresh whose playlist was removed, relinked, replaced or is no longer the open one writes no stale rows", async () => {
  const a = "rm1", b = "rm2", c = "rm3";
  const ma = synth(a, 3), mb = synth(b, 5), mc = synth(c, 2);
  wire({ [a]: ma, [b]: mb, [c]: mc });
  try {
    await addTo(a); await addTo(b);
    const ahead = () => { core.STATE.active = libOf(a).id; return core.refreshAhead(); };
    const grow = (m) => { m.pages[0].doc.data.push({ id: "extra", type: "tracks", meta: { itemId: "it-extra" } }); m.pages[0].doc.included.push({ id: "extra", type: "tracks", attributes: { title: "Extra", duration: "PT1M" }, relationships: { artists: { data: [{ id: "arx", type: "artists" }] } } }, { id: "arx", type: "artists", attributes: { name: "Xa" } }); m.record.data.attributes.numberOfItems++; };
    grow(ma);
    // 1. another playlist chosen: the playlist read is still refreshed, the open one stays open
    let h = ahead(), listed = await h.list();
    core.STATE.active = libOf(b).id;
    await core.refresh({ id: h.id, url: h.url, listed });
    assert.strictEqual(libOf(a).playlist.tracks.length, 4);
    assert.strictEqual(core.STATE.active, libOf(b).id);
    // 2. the link changed to another playlist
    ma.pages[0].doc.data.pop(); ma.pages[0].doc.included.splice(-2); ma.record.data.attributes.numberOfItems--;
    h = ahead(); listed = await h.list();
    await core.libraryOp({ op: "set_url", id: libOf(a).id, url: link(c), confirm: true });
    const afterRelink = JSON.stringify(libOf(c).playlist);
    assert.strictEqual(libOf(c).playlist.tracks.length, 2);
    await core.refresh({ id: h.id, url: h.url, listed });
    assert.strictEqual(JSON.stringify(libOf(c).playlist), afterRelink, "the old link's rows are not written into the new one");
    // 3. a configuration imported: the id is another library's now
    h = (core.STATE.active = libOf(c).id, core.refreshAhead()); listed = await h.list();
    const lib = libOf(c); const was = JSON.stringify(lib.playlist);
    lib.url = link(b); lib.playlist = { ...lib.playlist, tracks: lib.playlist.tracks.slice(0, 1) };
    const mid = JSON.stringify(lib.playlist);
    await core.refresh({ id: h.id, url: h.url, listed });
    assert.strictEqual(JSON.stringify(lib.playlist), mid, "another link: nothing written");
    void was;
    // 4. removed
    core.STATE.active = libOf(b).id;
    h = core.refreshAhead(); listed = await h.list();
    const n = core.STATE.libraries.length;
    await core.libraryOp({ op: "remove", id: h.id });
    assert.strictEqual(core.STATE.libraries.length, n - 1);
    const v = await core.refresh({ id: h.id, url: h.url, listed });
    assert.ok(v && !v.fetch_report, "answers with the view");
    assert.strictEqual(core.STATE.libraries.length, n - 1, "nothing came back");
    assert.ok(!core.STATE.libraries.some((l) => l.id === h.id));
  } finally { unwire(); }
});

test("a read of another login is not merged: the refresh throws and the playlist stays", async () => {
  const id = "rl1", m = synth(id, 3);
  const { auth } = wire({ [id]: m });
  try {
    await addTo(id);
    const h = core.refreshAhead(), listed = await h.list();
    const before = JSON.stringify(libOf(id).playlist);
    auth.login({ id: "u-other", name: "O", country: "DE" });
    assert.strictEqual(await code(core.refresh({ id: h.id, url: h.url, listed })), "td_changing");
    auth.logout("expired");
    assert.strictEqual(await code(core.refresh({ id: h.id, url: h.url, listed })), "td_expired");
    assert.strictEqual(JSON.stringify(libOf(id).playlist), before);
  } finally { unwire(); }
});

// ---------------- the server: the routes and the queue ----------------

test("/api/tidal/* answer the login and the picker's lists; a long TIDAL read does not hold the file queue, and its merge comes last", async () => {
  const { startServer } = require("../dist/server");
  const http = require("http");
  const dataDir = fs.mkdtempSync(path.join(tmp, "server-"));
  const id = "sv1", own2 = "own-2";
  const r = rig({ stored: goodLogin({ user: { id: "u-777", name: "Kora", country: "DE" } }), tidal: goodTidal(), window: goodWindow });
  const server = await startServer({ dataDir, port: 0, tidal: r.auth });
  const port = server.address().port;
  const post = (url, body = {}) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port, path: url, method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data) } }, (res) => {
      const chunks = []; res.on("data", (c) => chunks.push(c));
      res.on("end", () => { let j; try { j = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { j = null; } resolve({ status: res.statusCode, body: j, at: Date.now() }); });
    });
    req.on("error", reject); req.end(data);
  });
  const get = (url) => new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port, path: url }, (res) => { const c = []; res.on("data", (x) => c.push(x)); res.on("end", () => resolve(JSON.parse(Buffer.concat(c).toString("utf8")))); }).on("error", reject));
  const clock = fakeClock();
  const m = synth(id, 40), m2 = synth(own2, 3), m3 = synth("sv3", 40), m4 = synth("sv4", 40), m5 = synth("sv5", 40);
  const srv = tidalServer(clock, { [id]: m, [own2]: m2, sv3: m3, sv4: m4, sv5: m5 }, { record: { data: fx("lists-basic").collection.data }, pages: [] });
  td.setClock(clock); td.setFetch(srv.fetch);
  try {
    assert.strictEqual((await get("/api/app")).tidal, true);
    assert.deepStrictEqual((await post("/api/tidal/status")).body, { available: true, state: "connected", name: "Kora", kept: true });
    assert.deepStrictEqual((await post("/api/tidal/disconnect")).body, { available: true, state: "none", kept: true });
    assert.strictEqual(r.stored, null);
    assert.strictEqual((await post("/api/tidal/lists")).status, 500, "no login: an error, not a list");
    assert.strictEqual((await post("/api/tidal/lists")).body.code, "td_sign_in");
    assert.deepStrictEqual((await post("/api/tidal/connect")).body, { available: true, state: "connected", name: "Kora", kept: true });
    assert.deepStrictEqual((await post("/api/tidal/cancel")).body, { available: true, state: "connected", name: "Kora", kept: true });
    // the add dialog's picker: what is in DJ HQ already is known
    const L = fx("lists-basic");
    srv.hooks.push((rec) => {
      if (rec.rel === "/playlists") { const p = L.own.find((x) => x.cursor === rec.cursor); return p ? json(200, p.doc) : json(404, {}); }
      if (rec.rel === "/userCollectionPlaylists/me/relationships/items") { const p = L.saved.find((x) => x.cursor === rec.cursor); return p ? json(200, p.doc) : json(404, {}); }
    });
    assert.strictEqual((await post("/api/library", { op: "add", url: link(own2) })).status, 200);
    const lists = (await post("/api/tidal/lists")).body;
    assert.strictEqual(lists.available, true);
    assert.deepStrictEqual(lists.playlists.map((p) => [p.name, p.own, p.known]), [["My house", true, false], ["Warm-up house", true, true], ["Peak time", true, false], ["Saved by someone", false, false]]);
    assert.deepStrictEqual(lists.collection, { url: "https://tidal.com/my-collection/tracks#u-1", count: 321, known: false });
    srv.hooks.length = 0;

    // a long read: page 2 waits; the file queue must stay free
    assert.strictEqual((await post("/api/library", { op: "add", url: link(id) })).status, 200);
    let held, release; const came = new Promise((res) => { held = res; }), gate = new Promise((res) => { release = res; });
    srv.hooks.push(async (rec) => { if (rec.cursor === "c2") { held(); await gate; } });
    const refresh = post("/api/refresh");
    await withTimeoutMs(came, 5000, "the read reached page 2");
    const rescan = await withTimeoutMs(post("/api/rescan"), 5000, "a file action while the read waits");
    assert.strictEqual(rescan.status, 200, "the queue is not held by the read");
    // a refresh of a playlist added meanwhile in the queue also goes through
    release();
    const done = await refresh;
    assert.strictEqual(done.status, 200);
    assert.ok(done.at >= rescan.at, "the file action finished before the read did");
    assert.deepStrictEqual(done.body.fetch_report, { unreadable: 0, gone: 0 });
    // an error of the slow half is the answer, as for every route
    srv.hooks.length = 0; srv.hooks.push((rec) => rec.cursor === "c2" ? json(404, {}) : undefined);
    const bad = await post("/api/refresh");
    assert.deepStrictEqual([bad.status, bad.body.code], [500, "td_not_found"]);

    // Add and Change link read TIDAL outside the queue too: a long read leaves the file actions free, the saving comes last
    const holdAt = (pl) => {
      let held, release; const came = new Promise((res) => { held = res; }), gate = new Promise((res) => { release = res; });
      srv.hooks.length = 0;
      srv.hooks.push(async (rec) => { if (rec.cursor === "c2" && rec.rel.includes(pl)) { held(); await gate; } });
      return { came, release };
    };
    const h1 = holdAt("sv3");
    const add = post("/api/library", { op: "add", url: link("sv3") });
    await withTimeoutMs(h1.came, 5000, "Add reached page 2");
    const rescan2 = await withTimeoutMs(post("/api/rescan"), 5000, "a file action while Add waits");
    assert.strictEqual(rescan2.status, 200, "the queue is not held by Add");
    h1.release();
    const added = await add;
    assert.strictEqual(added.status, 200);
    assert.ok(added.at >= rescan2.at, "the file action finished before Add did");
    assert.strictEqual(added.body.tracks.length, 40);
    const h2 = holdAt("sv4");
    const relink = post("/api/library", { op: "set_url", url: link("sv4"), confirm: true });
    await withTimeoutMs(h2.came, 5000, "Change link reached page 2");
    const rescan3 = await withTimeoutMs(post("/api/rescan"), 5000, "a file action while Change link waits");
    assert.strictEqual(rescan3.status, 200, "the queue is not held by Change link");
    h2.release();
    const relinked = await relink;
    assert.strictEqual(relinked.status, 200);
    assert.ok(relinked.at >= rescan3.at, "the file action finished before Change link did");
    assert.strictEqual(relinked.body.tracks[0].id, "tidal:ssv4-001");
    // an error of the slow half is the answer, and nothing was changed or added
    srv.hooks.length = 0; srv.hooks.push((rec) => rec.cursor === "c2" ? json(404, {}) : undefined);
    const libsBefore = core.STATE.libraries.length;
    const badAdd = await post("/api/library", { op: "add", url: link("sv5") });
    assert.deepStrictEqual([badAdd.status, badAdd.body.code], [500, "td_not_found"]);
    assert.strictEqual(core.STATE.libraries.length, libsBefore);
    // a link the recognising refuses (an album) is answered as an error and the server lives on
    for (const body of [{ op: "add", url: "https://tidal.com/browse/album/123" }, { op: "set_url", url: "https://tidal.com/browse/album/123" }]) {
      const refused = await withTimeoutMs(post("/api/library", body), 5000, body.op + " with an album link");
      assert.strictEqual(refused.status, 500, body.op);
      assert.ok(refused.body.code || refused.body.error, body.op + ": a code in the answer");
    }
    assert.strictEqual(core.STATE.libraries.length, libsBefore);
    assert.strictEqual((await post("/api/rescan")).status, 200, "the server is still there");
  } finally {
    await new Promise((res) => server.close(res)); unwire();
    core.shutdown();
  }
});
const withTimeoutMs = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("no answer in time: " + what)), ms))]);

// ---------------- the end ----------------

(async () => {
  for (const run of pending) await run();
  assert.strictEqual(netCalls, 0, "the global fetch was never called");
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
